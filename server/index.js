const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const http = require('http');
const { Server } = require('socket.io');
const db = require('./database');

function createNotification(userId, actorId, type, message, postId = null) {
    if (!userId || userId === actorId) return;
    try {
        db.prepare('INSERT INTO notifications (user_id, actor_id, type, post_id, message) VALUES (?, ?, ?, ?, ?)').run(userId, actorId || null, type, postId, message);
    } catch (e) {}
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'neo-otakus-secret-key-2024-ultimate';

// Active users tracking
const activeUsers = new Map();

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Ensure upload directories
const uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, '..', 'uploads');
const videoDir = path.join(uploadsDir, 'videos');
const imagesDir = path.join(uploadsDir, 'images');
const avatarsDir = path.join(uploadsDir, 'avatars');
const chatDir = path.join(uploadsDir, 'chat');
fs.mkdirSync(videoDir, { recursive: true });
fs.mkdirSync(imagesDir, { recursive: true });
fs.mkdirSync(avatarsDir, { recursive: true });
fs.mkdirSync(chatDir, { recursive: true });

// Multer config
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        if (file.fieldname === 'avatar') cb(null, avatarsDir);
        else if (file.fieldname === 'chat_media') cb(null, chatDir);
        else if (file.mimetype.startsWith('video/')) cb(null, videoDir);
        else cb(null, imagesDir);
    },
    filename: (req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname);
        cb(null, unique);
    }
});
const upload = multer({ storage, limits: { fileSize: 200 * 1024 * 1024 } });

// JWT Auth Middleware
function auth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Token requis' });
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const dbUser = db.prepare('SELECT id, username, role, is_blocked FROM users WHERE id = ?').get(decoded.id);
        if (!dbUser || dbUser.is_blocked) return res.status(403).json({ error: 'Compte bloqué' });
        req.user = { ...decoded, role: dbUser.role };
        next();
    } catch (e) { res.status(401).json({ error: 'Token invalide' }); }
}

function optionalAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.split(' ')[1];
    if (token) {
        try { req.user = jwt.verify(token, JWT_SECRET); } catch (e) {}
    }
    next();
}

// Static files
app.use('/uploads', express.static(uploadsDir));

// ============ AUTH ROUTES ============
app.post('/api/auth/register', (req, res) => {
    const { username, email, password, display_name } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'Tous les champs sont requis' });

    const exists = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email);
    if (exists) return res.status(400).json({ error: 'Nom d\'utilisateur ou email déjà utilisé' });

    const hash = bcrypt.hashSync(password, 10);
    const result = db.prepare('INSERT INTO users (username, email, password, display_name, avatar) VALUES (?, ?, ?, ?, ?)').run(
        username, email, hash, display_name || username,
        `https://api.dicebear.com/7.x/bottts/svg?seed=${username}`
    );

    const user = db.prepare('SELECT id, username, email, display_name, avatar, role, xp, level FROM users WHERE id = ?').get(result.lastInsertRowid);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

    io.emit('stats-update', { totalMembers: db.prepare('SELECT COUNT(*) as count FROM users').get().count });
    res.json({ user, token });
});

app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(username, username);
    if (!user || !bcrypt.compareSync(password, user.password)) return res.status(401).json({ error: 'Identifiants incorrects' });
    if (user.is_blocked) return res.status(403).json({ error: 'Compte bloqué' });
    db.prepare('UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE id = ?').run(user.id);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user.id, username: user.username, email: user.email, display_name: user.display_name, avatar: user.avatar, bio: user.bio, role: user.role, xp: user.xp, level: user.level, preferences: parsePreferences(user.preferences) }, token });
});

const PREF_ALLOWED = {
    theme: ['sakura', 'ocean', 'sunset', 'matcha'],
    font: ['default', 'rounded', 'kawaii', 'tech'],
    letter_style: ['normal', 'spaced', 'caps'],
    text_size: ['small', 'normal', 'large']
};
const PREF_DEFAULTS = { theme: 'sakura', font: 'default', letter_style: 'normal', text_size: 'normal' };

function parsePreferences(raw) {
    let parsed = {};
    try { parsed = JSON.parse(raw || '{}'); } catch (e) { parsed = {}; }
    const clean = { ...PREF_DEFAULTS };
    if (parsed && typeof parsed === 'object') {
        for (const key of Object.keys(PREF_ALLOWED)) {
            if (PREF_ALLOWED[key].includes(parsed[key])) clean[key] = parsed[key];
        }
    }
    return clean;
}

app.get('/api/auth/me', auth, (req, res) => {
    const user = db.prepare('SELECT id, username, email, display_name, avatar, banner, bio, role, xp, level, preferences, created_at FROM users WHERE id = ?').get(req.user.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });
    user.preferences = parsePreferences(user.preferences);
    res.json(user);
});

// ============ USER PROFILES ============
app.get('/api/users/search/:query', (req, res) => {
    const allUsers = db.prepare('SELECT id, username, display_name, avatar, role FROM users WHERE username LIKE ? OR display_name LIKE ? LIMIT 20').all(`%${req.params.query}%`, `%${req.params.query}%`);
    res.json(allUsers);
});

app.get('/api/users', auth, (req, res) => {
    const users = db.prepare('SELECT id, username, display_name, avatar, role, xp, level FROM users ORDER BY xp DESC LIMIT 50').all();
    res.json(users);
});

app.get('/api/users/:id', (req, res) => {
    const user = db.prepare('SELECT id, username, display_name, avatar, banner, bio, role, xp, level, created_at FROM users WHERE id = ?').get(req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });
    user.posts_count = db.prepare('SELECT COUNT(*) as count FROM posts WHERE user_id = ?').get(user.id).count;
    user.followers_count = db.prepare('SELECT COUNT(*) as count FROM follows WHERE following_id = ?').get(user.id).count;
    user.following_count = db.prepare('SELECT COUNT(*) as count FROM follows WHERE follower_id = ?').get(user.id).count;
    res.json(user);
});

app.put('/api/users/profile', auth, upload.single('avatar'), (req, res) => {
    const { display_name, bio, email } = req.body;
    let avatar = req.file ? `/uploads/avatars/${req.file.filename}` : undefined;

    if (email !== undefined) {
        const cleanEmail = String(email).trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return res.status(400).json({ error: 'Email invalide' });
        const taken = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(cleanEmail, req.user.id);
        if (taken) return res.status(400).json({ error: 'Email déjà utilisé' });
        db.prepare('UPDATE users SET email = ? WHERE id = ?').run(cleanEmail, req.user.id);
    }

    if (avatar) {
        db.prepare('UPDATE users SET display_name = COALESCE(?, display_name), bio = COALESCE(?, bio), avatar = ? WHERE id = ?').run(display_name, bio, avatar, req.user.id);
    } else {
        db.prepare('UPDATE users SET display_name = COALESCE(?, display_name), bio = COALESCE(?, bio) WHERE id = ?').run(display_name, bio, req.user.id);
    }

    const user = db.prepare('SELECT id, username, display_name, avatar, bio, email, role, xp, level FROM users WHERE id = ?').get(req.user.id);
    res.json(user);
});

// ============ ACCOUNT SETTINGS (PANEL UTILISATEUR) ============
app.put('/api/account/preferences', auth, (req, res) => {
    const prefs = parsePreferences(JSON.stringify(req.body || {}));
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(JSON.stringify(prefs), req.user.id);
    res.json({ preferences: prefs });
});

app.put('/api/account/password', auth, (req, res) => {
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password) return res.status(400).json({ error: 'Tous les champs sont requis' });
    if (String(new_password).length < 6) return res.status(400).json({ error: 'Mot de passe trop court (min 6)' });
    const user = db.prepare('SELECT password FROM users WHERE id = ?').get(req.user.id);
    if (!user || !bcrypt.compareSync(String(current_password), user.password)) {
        return res.status(400).json({ error: 'Mot de passe actuel incorrect' });
    }
    const hash = bcrypt.hashSync(String(new_password), 10);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, req.user.id);
    res.json({ success: true });
});

// Follow system
app.post('/api/users/:id/follow', auth, (req, res) => {
    if (req.params.id == req.user.id) return res.status(400).json({ error: 'Tu ne peux pas te suivre toi-même' });
    try {
        const r = db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)').run(req.user.id, req.params.id);
        if (r.changes > 0) createNotification(Number(req.params.id), req.user.id, 'follow', `${req.user.display_name || req.user.username} te suit maintenant`);
        res.json({ success: true });
    } catch { res.status(400).json({ error: 'Erreur' }); }
});

app.delete('/api/users/:id/follow', auth, (req, res) => {
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(req.user.id, req.params.id);
    res.json({ success: true });
});

app.get('/api/users/:id/followers', (req, res) => {
    const followers = db.prepare('SELECT u.id, u.username, u.display_name, u.avatar FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.following_id = ?').all(req.params.id);
    res.json(followers);
});

app.get('/api/users/:id/following', (req, res) => {
    const following = db.prepare('SELECT u.id, u.username, u.display_name, u.avatar FROM follows f JOIN users u ON u.id = f.following_id WHERE f.follower_id = ?').all(req.params.id);
    res.json(following);
});

// ============ POSTS ROUTES ============
app.get('/api/posts', optionalAuth, (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = 20;
    const offset = (page - 1) * limit;
    const filter = req.query.filter || 'all';

    let posts;
    if (filter === 'video') {
        posts = db.prepare("SELECT p.*, u.username, u.display_name, u.avatar FROM posts p JOIN users u ON u.id = p.user_id WHERE p.type = 'video' ORDER BY p.created_at DESC LIMIT ? OFFSET ?").all(limit, offset);
    } else if (filter === 'trending') {
        posts = db.prepare('SELECT p.*, u.username, u.display_name, u.avatar FROM posts p JOIN users u ON u.id = p.user_id ORDER BY (p.likes_count * 2 + p.comments_count * 3 + p.shares_count * 5) DESC LIMIT ? OFFSET ?').all(limit, offset);
    } else if (filter !== 'all') {
        posts = db.prepare('SELECT p.*, u.username, u.display_name, u.avatar FROM posts p JOIN users u ON u.id = p.user_id WHERE p.tags LIKE ? ORDER BY p.created_at DESC LIMIT ? OFFSET ?').all(`%${filter}%`, limit, offset);
    } else {
        posts = db.prepare('SELECT p.*, u.username, u.display_name, u.avatar FROM posts p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT ? OFFSET ?').all(limit, offset);
    }

    // Check if user liked posts
    if (req.user) {
        const likedPosts = db.prepare('SELECT post_id FROM likes WHERE user_id = ?').all(req.user.id).map(l => l.post_id);
        posts = posts.map(p => ({...p, isLiked: likedPosts.includes(p.id) }));
    }

    const total = db.prepare('SELECT COUNT(*) as count FROM posts').get().count;
    res.json({ posts, total, page, hasMore: offset + limit < total });
});

app.post('/api/posts', auth, upload.single('media'), (req, res) => {
    const { title, content, tags, type } = req.body;
    if (!title) return res.status(400).json({ error: 'Titre requis' });

    let videoUrl = '';
    let imageUrl = '';
    if (req.file) {
        if (req.file.mimetype.startsWith('video/')) videoUrl = `/uploads/videos/${req.file.filename}`;
        else imageUrl = `/uploads/images/${req.file.filename}`;
    }

    const result = db.prepare('INSERT INTO posts (user_id, type, title, content, video_url, image_url, tags) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        req.user.id, type || 'text', title, content || '', videoUrl, imageUrl, tags || ''
    );

    const post = db.prepare('SELECT p.*, u.username, u.display_name, u.avatar FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?').get(result.lastInsertRowid);

    // Add XP
    db.prepare('UPDATE users SET xp = xp + 10 WHERE id = ?').run(req.user.id);

    io.emit('new-post', post);
    res.status(201).json(post);
});

app.post('/api/posts/:id/like', auth, (req, res) => {
    try {
        const result = db.prepare('INSERT OR IGNORE INTO likes (user_id, post_id) VALUES (?, ?)').run(req.user.id, req.params.id);
        if (result.changes > 0) {
            db.prepare('UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?').run(req.params.id);
            db.prepare('UPDATE users SET xp = xp + 1 WHERE id = ?').run(req.user.id);
            const post = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(req.params.id);
            if (post) createNotification(post.user_id, req.user.id, 'like', `${req.user.display_name || req.user.username} a aimé ta publication`, req.params.id);
        }
        const row = db.prepare('SELECT likes_count FROM posts WHERE id = ?').get(req.params.id);
        res.json({ likes: row ? row.likes_count : 0 });
    } catch { res.status(400).json({ error: 'Erreur' }); }
});

app.delete('/api/posts/:id/like', auth, (req, res) => {
    const result = db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(req.user.id, req.params.id);
    if (result.changes > 0) {
        db.prepare('UPDATE posts SET likes_count = MAX(likes_count - 1, 0) WHERE id = ?').run(req.params.id);
    }
    const row = db.prepare('SELECT likes_count FROM posts WHERE id = ?').get(req.params.id);
    res.json({ likes: row ? row.likes_count : 0 });
});

app.delete('/api/posts/:id', auth, (req, res) => {
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post non trouvé' });
    if (post.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Non autorisé' });
    db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ COMMENTS ============
app.get('/api/posts/:id/comments', (req, res) => {
    const comments = db.prepare('SELECT c.*, u.username, u.display_name, u.avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.post_id = ? ORDER BY c.created_at ASC').all(req.params.id);
    res.json(comments);
});

app.post('/api/posts/:id/comments', auth, (req, res) => {
    const { content } = req.body;
    if (!content) return res.status(400).json({ error: 'Contenu requis' });

    const result = db.prepare('INSERT INTO comments (user_id, post_id, content) VALUES (?, ?, ?)').run(req.user.id, req.params.id, content);
    const count = db.prepare('SELECT COUNT(*) as count FROM comments WHERE post_id = ?').get(req.params.id).count;
    db.prepare('UPDATE posts SET comments_count = ? WHERE id = ?').run(count, req.params.id);

    const comment = db.prepare('SELECT c.*, u.username, u.display_name, u.avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(result.lastInsertRowid);

    db.prepare('UPDATE users SET xp = xp + 2 WHERE id = ?').run(req.user.id);
    const postOwner = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(req.params.id);
    if (postOwner) createNotification(postOwner.user_id, req.user.id, 'comment', `${req.user.display_name || req.user.username} a commenté ta publication`, req.params.id);
    io.emit('new-comment', { postId: req.params.id, comment });
    res.status(201).json(comment);
});

// ============ MESSAGES (CHAT) ============
const CHAT_REACTIONS = ['❤️', '😂', '🔥', '😮', '😢', '👍', '🌸', '🎉'];

function getReactionsMap(scope, ids) {
    if (!ids.length) return {};
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT message_id, emoji, user_id FROM message_reactions WHERE scope = ? AND message_id IN (${placeholders})`).all(scope, ...ids);
    const map = {};
    for (const r of rows) {
        if (!map[r.message_id]) map[r.message_id] = {};
        if (!map[r.message_id][r.emoji]) map[r.message_id][r.emoji] = [];
        map[r.message_id][r.emoji].push(r.user_id);
    }
    return map;
}

function withReactions(messages, scope) {
    const map = getReactionsMap(scope, messages.map(m => m.id));
    return messages.map(m => ({ ...m, reactions: map[m.id] || {} }));
}

app.get('/api/conversations', auth, (req, res) => {
    const conversations = db.prepare(`
    SELECT c.*, u1.username as user1_name, u1.avatar as user1_avatar, u2.username as user2_name, u2.avatar as user2_avatar,
      (SELECT COUNT(*) FROM messages m WHERE m.sender_id = CASE WHEN c.user1_id = ? THEN c.user2_id ELSE c.user1_id END AND m.receiver_id = ? AND m.is_read = 0) as unread
    FROM conversations c
    JOIN users u1 ON u1.id = c.user1_id
    JOIN users u2 ON u2.id = c.user2_id
    WHERE (c.user1_id = ? OR c.user2_id = ?) AND COALESCE(c.status, 'accepted') != 'declined'
    ORDER BY c.last_message_at DESC
  `).all(req.user.id, req.user.id, req.user.id, req.user.id);

    const enriched = conversations.map(c => {
        const otherUser = c.user1_id === req.user.id ? { id: c.user2_id, username: c.user2_name, avatar: c.user2_avatar } : { id: c.user1_id, username: c.user1_name, avatar: c.user1_avatar };
        return {...c, otherUser };
    });

    res.json(enriched);
});

app.get('/api/conversations/:userId', auth, (req, res) => {
    const otherId = parseInt(req.params.userId);
    if (!otherId) return res.status(400).json({ error: 'Utilisateur invalide' });
    const user1 = Math.min(req.user.id, otherId);
    const user2 = Math.max(req.user.id, otherId);

    const conv = db.prepare('SELECT * FROM conversations WHERE user1_id = ? AND user2_id = ?').get(user1, user2);
    const rows = db.prepare('SELECT m.*, u.username, u.display_name, u.avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE (m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?) ORDER BY m.id ASC LIMIT 100').all(req.user.id, otherId, otherId, req.user.id);
    const messages = withReactions(rows, 'private');

    db.prepare('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0').run(otherId, req.user.id);

    res.json({ conversation: conv || null, messages, status: conv ? (conv.status || 'accepted') : 'none', invited_by: conv ? conv.invited_by : null });
});

app.post('/api/conversations/:userId/invite', auth, (req, res) => {
    const otherId = parseInt(req.params.userId);
    if (!otherId || otherId === Number(req.user.id)) return res.status(400).json({ error: 'Utilisateur invalide' });
    const other = db.prepare('SELECT id, username, display_name FROM users WHERE id = ?').get(otherId);
    if (!other) return res.status(404).json({ error: 'Utilisateur non trouvé' });
    const user1 = Math.min(req.user.id, otherId);
    const user2 = Math.max(req.user.id, otherId);
    let conv = db.prepare('SELECT * FROM conversations WHERE user1_id = ? AND user2_id = ?').get(user1, user2);
    if (conv && (conv.status === 'accepted')) return res.json({ success: true, status: 'accepted' });
    if (conv && conv.status === 'pending' && conv.invited_by !== req.user.id) {
        // L'autre a déjà invité : acceptation automatique
        db.prepare("UPDATE conversations SET status = 'accepted' WHERE id = ?").run(conv.id);
        io.to(`user-${otherId}`).emit('dm-invite-updated', { userId: req.user.id, status: 'accepted' });
        return res.json({ success: true, status: 'accepted' });
    }
    if (conv) {
        db.prepare("UPDATE conversations SET status = 'pending', invited_by = ? WHERE id = ?").run(req.user.id, conv.id);
    } else {
        db.prepare("INSERT INTO conversations (user1_id, user2_id, status, invited_by) VALUES (?, ?, 'pending', ?)").run(user1, user2, req.user.id);
    }
    createNotification(otherId, req.user.id, 'dm_invite', `${req.user.display_name || req.user.username} t'invite à discuter en privé`);
    io.to(`user-${otherId}`).emit('dm-invite', { from: req.user.id, fromName: req.user.display_name || req.user.username });
    res.json({ success: true, status: 'pending' });
});

app.post('/api/conversations/:userId/accept', auth, (req, res) => {
    const otherId = parseInt(req.params.userId);
    const user1 = Math.min(req.user.id, otherId);
    const user2 = Math.max(req.user.id, otherId);
    const conv = db.prepare('SELECT * FROM conversations WHERE user1_id = ? AND user2_id = ?').get(user1, user2);
    if (!conv) return res.status(404).json({ error: 'Invitation introuvable' });
    if (conv.status !== 'pending') return res.json({ success: true, status: conv.status || 'accepted' });
    db.prepare("UPDATE conversations SET status = 'accepted' WHERE id = ?").run(conv.id);
    const senderId = conv.invited_by;
    if (senderId) {
        createNotification(senderId, req.user.id, 'dm_accept', `${req.user.display_name || req.user.username} a accepté ton invitation`);
        io.to(`user-${senderId}`).emit('dm-invite-updated', { userId: req.user.id, status: 'accepted' });
    }
    res.json({ success: true, status: 'accepted' });
});

app.post('/api/conversations/:userId/decline', auth, (req, res) => {
    const otherId = parseInt(req.params.userId);
    const user1 = Math.min(req.user.id, otherId);
    const user2 = Math.max(req.user.id, otherId);
    const conv = db.prepare('SELECT * FROM conversations WHERE user1_id = ? AND user2_id = ?').get(user1, user2);
    if (!conv) return res.status(404).json({ error: 'Invitation introuvable' });
    if (conv.status !== 'pending') return res.json({ success: true, status: conv.status });
    if (conv.invited_by === req.user.id) return res.status(400).json({ error: 'Tu ne peux pas refuser ta propre invitation' });
    db.prepare("UPDATE conversations SET status = 'declined' WHERE id = ?").run(conv.id);
    const senderId = conv.invited_by;
    if (senderId) {
        createNotification(senderId, req.user.id, 'dm_decline', `${req.user.display_name || req.user.username} a refusé ton invitation`);
        io.to(`user-${senderId}`).emit('dm-invite-updated', { userId: req.user.id, status: 'declined' });
    }
    res.json({ success: true, status: 'declined' });
});

app.post('/api/conversations/:userId/read', auth, (req, res) => {
    db.prepare('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0').run(req.params.userId, req.user.id);
    res.json({ success: true });
});

function cleanChatPayload(body) {
    const rawType = body.message_type;
    const type = ['text', 'image', 'video', 'audio'].includes(rawType) ? rawType : 'text';
    const text = (body.content == null ? '' : String(body.content)).trim().slice(0, 4000);
    let media = '';
    if (type !== 'text') {
        media = typeof body.media_url === 'string' ? body.media_url : '';
        if (!media.startsWith('/uploads/chat/') || media.includes('..')) return { error: 'Fichier invalide' };
    }
    if (type === 'text' && !text) return { error: 'Message requis' };
    return { type, text, media };
}

function chatPreview(type, text) {
    if (type === 'image') return '📷 Photo';
    if (type === 'video') return '🎬 Vidéo';
    if (type === 'audio') return '🎤 Message vocal';
    return text;
}

app.post('/api/messages', auth, (req, res) => {
    const { receiver_id } = req.body;
    const payload = cleanChatPayload(req.body);
    if (payload.error) return res.status(400).json({ error: payload.error });

    const receiverId = parseInt(receiver_id);
    if (!receiverId) return res.status(400).json({ error: 'Destinataire requis' });
    if (receiverId === Number(req.user.id)) return res.status(400).json({ error: "Impossible de s'écrire à soi-même" });
    const receiver = db.prepare('SELECT id FROM users WHERE id = ?').get(receiverId);
    if (!receiver) return res.status(404).json({ error: 'Utilisateur non trouvé' });

    const user1 = Math.min(req.user.id, receiverId);
    const user2 = Math.max(req.user.id, receiverId);
    let conv = db.prepare('SELECT * FROM conversations WHERE user1_id = ? AND user2_id = ?').get(user1, user2);
    const status = conv ? (conv.status || 'accepted') : 'none';

    if (status === 'none' || (status === 'pending' && conv.invited_by === req.user.id) || status === 'declined') {
        if (status === 'none' || status === 'declined') {
            if (conv) db.prepare("UPDATE conversations SET status = 'pending', invited_by = ? WHERE id = ?").run(req.user.id, conv.id);
            else db.prepare("INSERT INTO conversations (user1_id, user2_id, status, invited_by) VALUES (?, ?, 'pending', ?)").run(user1, user2, req.user.id);
            createNotification(receiverId, req.user.id, 'dm_invite', `${req.user.display_name || req.user.username} t'invite à discuter en privé`);
            io.to(`user-${receiverId}`).emit('dm-invite', { from: req.user.id, fromName: req.user.display_name || req.user.username });
        }
        return res.status(403).json({ error: "L'utilisateur doit accepter ton invitation avant que tu puisses écrire.", code: 'invitation_required' });
    }
    if (status === 'pending' && conv.invited_by !== req.user.id) {
        db.prepare("UPDATE conversations SET status = 'accepted' WHERE id = ?").run(conv.id);
        createNotification(conv.invited_by, req.user.id, 'dm_accept', `${req.user.display_name || req.user.username} a accepté ton invitation`);
        io.to(`user-${conv.invited_by}`).emit('dm-invite-updated', { userId: req.user.id, status: 'accepted' });
    }

    const result = db.prepare('INSERT INTO messages (sender_id, receiver_id, content, message_type, media_url) VALUES (?, ?, ?, ?, ?)').run(req.user.id, receiverId, payload.text, payload.type, payload.media);

    const message = db.prepare('SELECT m.*, u.username, u.display_name, u.avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?').get(result.lastInsertRowid);

    db.prepare('UPDATE conversations SET last_message = ?, last_message_at = CURRENT_TIMESTAMP WHERE id = ?').run(chatPreview(payload.type, payload.text), conv.id);

    io.to(`user-${receiverId}`).emit('new-message', message);
    io.to(`user-${req.user.id}`).emit('new-message', message);

    res.status(201).json({ ...message, reactions: {} });
});

app.delete('/api/messages/:id', auth, (req, res) => {
    const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
    if (!message) return res.status(404).json({ error: 'Message non trouvé' });
    if (message.sender_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Non autorisé' });
    db.prepare('DELETE FROM message_reactions WHERE scope = ? AND message_id = ?').run('private', message.id);
    db.prepare('DELETE FROM messages WHERE id = ?').run(message.id);
    const payload = { id: message.id, sender_id: message.sender_id, receiver_id: message.receiver_id };
    io.to(`user-${message.sender_id}`).emit('private-message-deleted', payload);
    io.to(`user-${message.receiver_id}`).emit('private-message-deleted', payload);
    res.json({ success: true });
});

// ============ CHAT UPLOAD (PHOTO / VIDEO / VOCAL) ============
app.post('/api/chat/upload', auth, upload.single('chat_media'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Fichier requis' });
    const mime = req.file.mimetype || '';
    let type = '';
    if (mime.startsWith('image/')) type = 'image';
    else if (mime.startsWith('video/')) type = 'video';
    else if (mime.startsWith('audio/')) type = 'audio';
    if (!type) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'Type de fichier non supporté' });
    }
    res.json({ url: `/uploads/chat/${req.file.filename}`, type });
});

// ============ CHAT ROOMS (PUBLIC & GROUP) ============
function isRoomMember(roomId, userId) {
    return !!db.prepare('SELECT 1 FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, userId);
}

function roomWithMeta(roomId, userId) {
    return db.prepare(`
        SELECT r.*, u.username as creator_name,
            (SELECT COUNT(*) FROM chat_room_members m WHERE m.room_id = r.id) as members_count,
            (SELECT content FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message,
            (SELECT message_type FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message_type,
            (SELECT created_at FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message_at,
            EXISTS(SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id AND m.user_id = ?) as is_member
        FROM chat_rooms r
        LEFT JOIN users u ON u.id = r.created_by
        WHERE r.id = ?
    `).get(userId, roomId);
}

app.get('/api/rooms', auth, (req, res) => {
    const rooms = db.prepare(`
        SELECT r.*, u.username as creator_name,
            (SELECT COUNT(*) FROM chat_room_members m WHERE m.room_id = r.id) as members_count,
            (SELECT content FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message,
            (SELECT message_type FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message_type,
            (SELECT created_at FROM chat_room_messages msg WHERE msg.room_id = r.id ORDER BY msg.id DESC LIMIT 1) as last_message_at,
            EXISTS(SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id AND m.user_id = ?) as is_member,
            CASE WHEN EXISTS(SELECT 1 FROM chat_room_members m3 WHERE m3.room_id = r.id AND m3.user_id = ?)
                THEN (SELECT COUNT(*) FROM chat_room_messages msg WHERE msg.room_id = r.id AND msg.user_id != ?
                    AND msg.id > COALESCE((SELECT m2.last_read_message_id FROM chat_room_members m2 WHERE m2.room_id = r.id AND m2.user_id = ?), 0))
                ELSE 0 END as unread
        FROM chat_rooms r
        LEFT JOIN users u ON u.id = r.created_by
        WHERE r.room_type = 'public' OR EXISTS(SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id AND m.user_id = ?)
        ORDER BY (r.room_type = 'public') DESC, COALESCE(last_message_at, r.created_at) DESC
    `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);
    res.json(rooms);
});

app.post('/api/rooms', auth, (req, res) => {
    const name = String(req.body.name || '').trim();
    if (name.length < 2 || name.length > 60) return res.status(400).json({ error: 'Nom du salon invalide (2 à 60 caractères)' });
    const roomType = req.body.room_type === 'public' ? 'public' : 'group';
    const icon = String(req.body.icon || '💬').slice(0, 8);
    const description = String(req.body.description || '').trim().slice(0, 200);

    const result = db.prepare('INSERT INTO chat_rooms (name, description, room_type, icon, created_by) VALUES (?, ?, ?, ?, ?)').run(name, description, roomType, icon, req.user.id);
    const roomId = result.lastInsertRowid;
    db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(roomId, req.user.id, 'owner');

    if (Array.isArray(req.body.member_ids)) {
        const addMember = db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id, role) VALUES (?, ?, ?)');
        const userExists = db.prepare('SELECT id FROM users WHERE id = ?');
        for (const raw of req.body.member_ids.slice(0, 100)) {
            const uid = parseInt(raw);
            if (!uid || uid === Number(req.user.id)) continue;
            if (userExists.get(uid)) addMember.run(roomId, uid, 'member');
        }
    }

    io.emit('rooms-update');
    res.status(201).json(roomWithMeta(roomId, req.user.id));
});

app.post('/api/rooms/:id/join', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (room.room_type !== 'public' && !isRoomMember(room.id, req.user.id)) {
        return res.status(403).json({ error: "Salon privé : demande à un membre de t'ajouter" });
    }
    db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(room.id, req.user.id, 'member');
    io.emit('rooms-update');
    res.json({ success: true });
});

app.delete('/api/rooms/:id/leave', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (room.room_type === 'group') {
        db.prepare('DELETE FROM chat_room_members WHERE room_id = ? AND user_id = ?').run(room.id, req.user.id);
        const left = db.prepare('SELECT COUNT(*) as count FROM chat_room_members WHERE room_id = ?').get(room.id).count;
        if (left === 0) db.prepare('DELETE FROM chat_rooms WHERE id = ?').run(room.id);
    }
    io.emit('rooms-update');
    res.json({ success: true });
});

app.get('/api/rooms/:id/members', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (room.room_type !== 'public' && !isRoomMember(room.id, req.user.id)) return res.status(403).json({ error: 'Accès refusé' });
    const members = db.prepare(`
        SELECT u.id, u.username, u.display_name, u.avatar, m.role, m.joined_at
        FROM chat_room_members m JOIN users u ON u.id = m.user_id
        WHERE m.room_id = ? ORDER BY (m.role = 'owner') DESC, m.joined_at ASC
    `).all(room.id);
    res.json(members);
});

app.post('/api/rooms/:id/members', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (!isRoomMember(room.id, req.user.id)) return res.status(403).json({ error: 'Seul un membre peut ajouter quelqu\'un' });
    const userId = parseInt(req.body.user_id);
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });
    db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(room.id, userId, 'member');
    io.emit('rooms-update');
    res.json({ success: true });
});

app.get('/api/rooms/:id/messages', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (room.room_type !== 'public' && !isRoomMember(room.id, req.user.id)) return res.status(403).json({ error: 'Accès refusé' });
    const rows = db.prepare(`
        SELECT m.*, u.username, u.display_name, u.avatar
        FROM chat_room_messages m JOIN users u ON u.id = m.user_id
        WHERE m.room_id = ? ORDER BY m.id DESC LIMIT 100
    `).all(room.id).reverse();
    if (isRoomMember(room.id, req.user.id)) {
        const last = db.prepare('SELECT MAX(id) as maxId FROM chat_room_messages WHERE room_id = ?').get(room.id).maxId || 0;
        db.prepare('UPDATE chat_room_members SET last_read_message_id = ? WHERE room_id = ? AND user_id = ?').run(last, room.id, req.user.id);
    }
    res.json(withReactions(rows, 'room'));
});

app.post('/api/rooms/:id/messages', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (room.room_type !== 'public' && !isRoomMember(room.id, req.user.id)) return res.status(403).json({ error: 'Accès refusé' });
    if (room.room_type === 'public' && !isRoomMember(room.id, req.user.id)) {
        db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(room.id, req.user.id, 'member');
        io.emit('rooms-update');
    }
    const payload = cleanChatPayload(req.body);
    if (payload.error) return res.status(400).json({ error: payload.error });
    const result = db.prepare('INSERT INTO chat_room_messages (room_id, user_id, message_type, content, media_url) VALUES (?, ?, ?, ?, ?)').run(room.id, req.user.id, payload.type, payload.text, payload.media);
    db.prepare('UPDATE chat_room_members SET last_read_message_id = ? WHERE room_id = ? AND user_id = ?').run(result.lastInsertRowid, room.id, req.user.id);
    const message = db.prepare(`
        SELECT m.*, u.username, u.display_name, u.avatar
        FROM chat_room_messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?
    `).get(result.lastInsertRowid);
    io.to(`room-${room.id}`).emit('room-message', { ...message, reactions: {} });
    res.status(201).json({ ...message, reactions: {} });
});

app.post('/api/rooms/:id/read', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    if (isRoomMember(room.id, req.user.id)) {
        const last = db.prepare('SELECT MAX(id) as maxId FROM chat_room_messages WHERE room_id = ?').get(room.id).maxId || 0;
        db.prepare('UPDATE chat_room_members SET last_read_message_id = ? WHERE room_id = ? AND user_id = ?').run(last, room.id, req.user.id);
    }
    res.json({ success: true });
});

app.delete('/api/rooms/:id/messages/:mid', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);
    if (!room) return res.status(404).json({ error: 'Salon non trouvé' });
    const message = db.prepare('SELECT * FROM chat_room_messages WHERE id = ? AND room_id = ?').get(req.params.mid, room.id);
    if (!message) return res.status(404).json({ error: 'Message non trouvé' });
    const isOwner = room.created_by === req.user.id || isRoomMember(room.id, req.user.id) && db.prepare("SELECT role FROM chat_room_members WHERE room_id = ? AND user_id = ?").get(room.id, req.user.id).role === 'owner';
    if (message.user_id !== req.user.id && !isOwner && req.user.role !== 'admin') return res.status(403).json({ error: 'Non autorisé' });
    db.prepare('DELETE FROM message_reactions WHERE scope = ? AND message_id = ?').run('room', message.id);
    db.prepare('DELETE FROM chat_room_messages WHERE id = ?').run(message.id);
    io.to(`room-${room.id}`).emit('room-message-deleted', { id: message.id, room_id: room.id });
    res.json({ success: true });
});

// ============ CHAT REACTIONS ============
app.post('/api/chat/reactions', auth, (req, res) => {
    const scope = req.body.scope === 'room' ? 'room' : req.body.scope === 'private' ? 'private' : null;
    const emoji = req.body.emoji;
    const messageId = parseInt(req.body.message_id);
    if (!scope || !CHAT_REACTIONS.includes(emoji) || !messageId) return res.status(400).json({ error: 'Réaction invalide' });

    let target;
    let roomId = null;
    if (scope === 'private') {
        target = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
        if (!target) return res.status(404).json({ error: 'Message non trouvé' });
        if (target.sender_id !== req.user.id && target.receiver_id !== req.user.id) return res.status(403).json({ error: 'Accès refusé' });
    } else {
        target = db.prepare('SELECT m.*, r.room_type FROM chat_room_messages m JOIN chat_rooms r ON r.id = m.room_id WHERE m.id = ?').get(messageId);
        if (!target) return res.status(404).json({ error: 'Message non trouvé' });
        roomId = target.room_id;
        if (target.room_type !== 'public' && !isRoomMember(roomId, req.user.id)) return res.status(403).json({ error: 'Accès refusé' });
    }

    const existing = db.prepare('SELECT id FROM message_reactions WHERE scope = ? AND message_id = ? AND user_id = ? AND emoji = ?').get(scope, messageId, req.user.id, emoji);
    if (existing) db.prepare('DELETE FROM message_reactions WHERE id = ?').run(existing.id);
    else db.prepare('INSERT INTO message_reactions (scope, message_id, user_id, emoji) VALUES (?, ?, ?, ?)').run(scope, messageId, req.user.id, emoji);

    const map = getReactionsMap(scope, [messageId]);
    const reactions = map[messageId] || {};
    if (scope === 'private') {
        io.to(`user-${target.sender_id}`).emit('chat-reaction', { scope, message_id: messageId, reactions });
        io.to(`user-${target.receiver_id}`).emit('chat-reaction', { scope, message_id: messageId, reactions });
    } else {
        io.to(`room-${roomId}`).emit('chat-reaction', { scope, message_id: messageId, room_id: roomId, reactions });
    }
    res.json({ reactions });
});

// ============ SHOP ============
app.get('/api/products', (req, res) => {
    const category = req.query.category || '';
    let products;
    if (category && category !== 'all') {
        products = db.prepare('SELECT * FROM products WHERE category = ? ORDER BY is_featured DESC, created_at DESC').all(category);
    } else {
        products = db.prepare('SELECT * FROM products ORDER BY is_featured DESC, created_at DESC').all();
    }
    res.json(products);
});

app.get('/api/products/featured', (req, res) => {
    const products = db.prepare('SELECT * FROM products WHERE is_featured = 1 ORDER BY created_at DESC').all();
    res.json(products);
});

app.get('/api/products/:id', (req, res) => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!product) return res.status(404).json({ error: 'Produit non trouvé' });
    res.json(product);
});

// Cart
app.get('/api/cart', auth, (req, res) => {
    const items = db.prepare('SELECT c.*, p.name, p.price, p.image_url, p.stock FROM cart c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?').all(req.user.id);
    res.json(items);
});

app.post('/api/cart', auth, (req, res) => {
    const { product_id, quantity } = req.body;
    const existing = db.prepare('SELECT * FROM cart WHERE user_id = ? AND product_id = ?').get(req.user.id, product_id);
    if (existing) {
        db.prepare('UPDATE cart SET quantity = quantity + ? WHERE id = ?').run(quantity || 1, existing.id);
    } else {
        db.prepare('INSERT INTO cart (user_id, product_id, quantity) VALUES (?, ?, ?)').run(req.user.id, product_id, quantity || 1);
    }
    const items = db.prepare('SELECT c.*, p.name, p.price, p.image_url, p.stock FROM cart c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?').all(req.user.id);
    res.json(items);
});

app.put('/api/cart/:id', auth, (req, res) => {
    const { quantity } = req.body;
    db.prepare('UPDATE cart SET quantity = ? WHERE id = ? AND user_id = ?').run(quantity, req.params.id, req.user.id);
    const items = db.prepare('SELECT c.*, p.name, p.price, p.image_url, p.stock FROM cart c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?').all(req.user.id);
    res.json(items);
});

app.delete('/api/cart/:id', auth, (req, res) => {
    db.prepare('DELETE FROM cart WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
    const items = db.prepare('SELECT c.*, p.name, p.price, p.image_url, p.stock FROM cart c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?').all(req.user.id);
    res.json(items);
});

// Orders
app.post('/api/orders', auth, (req, res) => {
    const cartItems = db.prepare('SELECT c.*, p.price, p.name FROM cart c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?').all(req.user.id);
    if (cartItems.length === 0) return res.status(400).json({ error: 'Panier vide' });

    const total = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const orderResult = db.prepare('INSERT INTO orders (user_id, total) VALUES (?, ?)').run(req.user.id, total);

    const stmt = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)');
    for (const item of cartItems) {
        stmt.run(orderResult.lastInsertRowid, item.product_id, item.quantity, item.price);
        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(item.quantity, item.product_id);
    }

    db.prepare('DELETE FROM cart WHERE user_id = ?').run(req.user.id);
    db.prepare('UPDATE users SET xp = xp + 50 WHERE id = ?').run(req.user.id);

    res.status(201).json({ id: orderResult.lastInsertRowid, total });
});

app.get('/api/orders', auth, (req, res) => {
    const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
    const enriched = orders.map(o => {
        o.items = db.prepare('SELECT oi.*, p.name, p.image_url FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?').all(o.id);
        return o;
    });
    res.json(enriched);
});

// ============ GAMES ============
app.get('/api/games/leaderboard/:game', (req, res) => {
    const scores = db.prepare('SELECT gs.*, u.username, u.display_name, u.avatar FROM game_scores gs JOIN users u ON u.id = gs.user_id WHERE gs.game_type = ? ORDER BY gs.score DESC LIMIT 50').all(req.params.game);
    res.json(scores);
});

app.post('/api/games/score', auth, (req, res) => {
    const { game_type, score, details } = req.body;
    db.prepare('INSERT INTO game_scores (user_id, game_type, score, details) VALUES (?, ?, ?, ?)').run(req.user.id, game_type, score, details || '');
    db.prepare('UPDATE users SET xp = xp + ? WHERE id = ?').run(Math.floor(score / 10), req.user.id);
    res.json({ success: true });
});

app.get('/api/games/my-scores', auth, (req, res) => {
    const scores = db.prepare('SELECT * FROM game_scores WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
    res.json(scores);
});

// ============ MUSIC ============
app.get('/api/music', (req, res) => {
    const anime = req.query.anime || '';
    let tracks;
    if (anime) {
        tracks = db.prepare('SELECT * FROM music_library WHERE anime = ? ORDER BY plays_count DESC').all(anime);
    } else {
        tracks = db.prepare('SELECT * FROM music_library ORDER BY plays_count DESC').all();
    }
    res.json(tracks);
});

app.get('/api/music/animes', (req, res) => {
    const animes = db.prepare('SELECT DISTINCT anime FROM music_library').all();
    res.json(animes.map(a => a.anime));
});

app.post('/api/music/:id/play', (req, res) => {
    db.prepare('UPDATE music_library SET plays_count = plays_count + 1 WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ STATS ============
app.get('/api/stats', (req, res) => {
    const totalMembers = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
    const totalPosts = db.prepare('SELECT COUNT(*) as count FROM posts').get().count;
    const totalVideos = db.prepare("SELECT COUNT(*) as count FROM posts WHERE type = 'video'").get().count;
    const totalLikes = db.prepare('SELECT COALESCE(SUM(likes_count), 0) as count FROM posts').get().count;
    const totalComments = db.prepare('SELECT COUNT(*) as count FROM comments').get().count;
    const totalProducts = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
    const totalOrders = db.prepare('SELECT COUNT(*) as count FROM orders').get().count;

    res.json({ totalMembers, totalPosts, totalVideos, totalLikes, totalComments, totalProducts, totalOrders });
});

// Get XP/Level info
app.get('/api/users/:id/level', (req, res) => {
    const user = db.prepare('SELECT xp, level FROM users WHERE id = ?').get(req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });

    const nextLevelXp = user.level * 100;
    const currentLevelXp = (user.level - 1) * 100;
    const progress = Math.min(100, ((user.xp - currentLevelXp) / (nextLevelXp - currentLevelXp)) * 100);

    res.json({...user, progress: Math.round(progress), nextLevelXp });
});

// ============ ADMIN ============
app.get('/api/admin/users', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const users = db.prepare('SELECT id, username, email, display_name, role, xp, level, created_at, is_blocked FROM users ORDER BY created_at DESC').all();
    res.json(users);
});

app.put('/api/admin/users/:id/role', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const { role } = req.body;
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
    res.json({ success: true });
});

app.delete('/api/admin/posts/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

app.post('/api/admin/products', auth, upload.single('image'), (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const { name, description, price, category, stock, is_featured } = req.body;
    const imageUrl = req.file ? `/uploads/images/${req.file.filename}` : '';

    db.prepare('INSERT INTO products (name, description, price, category, image_url, stock, is_featured) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        name, description, parseFloat(price), category, imageUrl, parseInt(stock), is_featured ? 1 : 0
    );
    res.json({ success: true });
});

app.delete('/api/admin/products/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ ADMIN (suite) ============
app.get('/api/admin/posts', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const posts = db.prepare('SELECT p.*, u.username, u.display_name FROM posts p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC').all();
    res.json(posts);
});

app.delete('/api/admin/users/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'Impossible de supprimer ton propre compte' });
    db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

app.get('/api/admin/orders', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const orders = db.prepare('SELECT o.*, u.username, u.display_name FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC').all();
    const enriched = orders.map(o => {
        o.items = db.prepare('SELECT oi.*, p.name FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?').all(o.id);
        return o;
    });
    res.json(enriched);
});

app.get('/api/admin/rooms', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const rooms = db.prepare('SELECT r.*, u.username AS creator FROM chat_rooms r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.created_at DESC').all();
    res.json(rooms);
});

app.delete('/api/admin/rooms/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    db.prepare('DELETE FROM chat_rooms WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ FAVORIS & NOTIFICATIONS ============
app.post('/api/posts/:id/favorite', auth, (req, res) => {
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Publication introuvable' });
    const existing = db.prepare('SELECT id FROM favorites WHERE user_id = ? AND post_id = ?').get(req.user.id, req.params.id);
    if (existing) {
        db.prepare('DELETE FROM favorites WHERE user_id = ? AND post_id = ?').run(req.user.id, req.params.id);
        res.json({ favorited: false });
    } else {
        db.prepare('INSERT INTO favorites (user_id, post_id) VALUES (?, ?)').run(req.user.id, req.params.id);
        res.json({ favorited: true });
    }
});

app.get('/api/favorites', auth, (req, res) => {
    const favs = db.prepare('SELECT p.*, u.username, u.display_name, u.avatar FROM favorites f JOIN posts p ON p.id = f.post_id JOIN users u ON u.id = p.user_id WHERE f.user_id = ? ORDER BY f.created_at DESC').all(req.user.id);
    res.json(favs);
});

app.get('/api/notifications', auth, (req, res) => {
    const notifs = db.prepare('SELECT n.*, u.username AS actor_username, u.display_name AS actor_name, u.avatar AS actor_avatar FROM notifications n LEFT JOIN users u ON u.id = n.actor_id WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 50').all(req.user.id);
    const unread = db.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c;
    res.json({ notifications: notifs, unread });
});

app.post('/api/notifications/read', auth, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json({ success: true });
});

// ============ STORIES ============
app.get('/api/stories', optionalAuth, (req, res) => {
    const stories = db.prepare(`
        SELECT s.*, u.username, u.display_name, u.avatar
        FROM stories s JOIN users u ON u.id = s.user_id
        ORDER BY s.created_at DESC, s.id DESC LIMIT 60
    `).all();
    res.json({ stories });
});

app.post('/api/stories', auth, upload.single('image'), (req, res) => {
    const caption = String(req.body.caption || '').trim().slice(0, 200);
    if (!req.file && !caption) return res.status(400).json({ error: 'Ajoute une image ou un texte' });
    if (req.file && !req.file.mimetype.startsWith('image/')) return res.status(400).json({ error: 'Format d\'image non supporté' });
    const imageUrl = req.file ? `/uploads/images/${req.file.filename}` : '';
    const result = db.prepare('INSERT INTO stories (user_id, image_url, caption) VALUES (?, ?, ?)').run(req.user.id, imageUrl, caption);
    db.prepare('UPDATE users SET xp = xp + 5 WHERE id = ?').run(req.user.id);
    const story = db.prepare(`
        SELECT s.*, u.username, u.display_name, u.avatar
        FROM stories s JOIN users u ON u.id = s.user_id WHERE s.id = ?
    `).get(result.lastInsertRowid);
    io.emit('story-new', story);
    res.status(201).json(story);
});

app.delete('/api/stories/:id', auth, (req, res) => {
    const story = db.prepare('SELECT * FROM stories WHERE id = ?').get(req.params.id);
    if (!story) return res.status(404).json({ error: 'Story introuvable' });
    if (story.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Accès refusé' });
    db.prepare('DELETE FROM stories WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ RECHERCHE GLOBALE ============
app.get('/api/search', optionalAuth, (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ users: [], posts: [] });
    const like = `%${q}%`;
    const users = db.prepare('SELECT id, username, display_name, avatar, role FROM users WHERE username LIKE ? OR display_name LIKE ? ORDER BY xp DESC LIMIT 10').all(like, like);
    const posts = db.prepare(`
        SELECT p.*, u.username, u.display_name, u.avatar
        FROM posts p JOIN users u ON u.id = p.user_id
        WHERE p.title LIKE ? OR p.content LIKE ? OR p.tags LIKE ?
        ORDER BY p.created_at DESC LIMIT 15
    `).all(like, like, like);
    res.json({ users, posts });
});

// ============ OTAKU CARDS ============
function computeCardStats(userId) {
    const posts = db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(userId).c;
    const comments = db.prepare('SELECT COUNT(*) AS c FROM comments WHERE user_id = ?').get(userId).c;
    const likesReceived = db.prepare('SELECT COUNT(*) AS c FROM likes l JOIN posts p ON p.id = l.post_id WHERE p.user_id = ?').get(userId).c;
    const favs = db.prepare('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?').get(userId).c;
    const games = db.prepare('SELECT COALESCE(SUM(score),0) AS s FROM game_scores WHERE user_id = ?').get(userId).s;
    const followers = db.prepare('SELECT COUNT(*) AS c FROM follows WHERE following_id = ?').get(userId).c;
    return {
        power: Math.min(100, posts * 5 + comments * 2 + Math.floor(likesReceived / 2)),
        speed: Math.min(100, Math.floor(games / 10)),
        skill: Math.min(100, favs * 2 + followers * 3)
    };
}

app.get('/api/cards/me', auth, (req, res) => {
    const card = db.prepare('SELECT * FROM otaku_cards WHERE user_id = ?').get(req.user.id);
    const user = db.prepare('SELECT username, display_name, avatar, level, xp, role FROM users WHERE id = ?').get(req.user.id);
    if (card && user && user.role !== 'admin') {
        const s = computeCardStats(req.user.id);
        card.power = s.power; card.speed = s.speed; card.skill = s.skill;
    }
    res.json({ card: card || null, user });
});

app.post('/api/cards', auth, (req, res) => {
    const { template, display_name, avatar, favorite_anime, bio, quote, power, speed, skill, level } = req.body;
    const user = db.prepare('SELECT level, xp, role FROM users WHERE id = ?').get(req.user.id);
    const isAdmin = user && user.role === 'admin';
    const userLevel = (user && user.level) || 1;
    const askedLevel = parseInt(level, 10);
    const lvl = isAdmin ? (Number.isFinite(askedLevel) && askedLevel > 0 ? askedLevel : userLevel) : userLevel;
    let p = power || 0, s = speed || 0, sk = skill || 0;
    if (!isAdmin) {
        const cs = computeCardStats(req.user.id);
        p = cs.power; s = cs.speed; sk = cs.skill;
    } else {
        p = Math.max(0, parseInt(p, 10) || 0); s = Math.max(0, parseInt(s, 10) || 0); sk = Math.max(0, parseInt(sk, 10) || 0);
    }
    const existing = db.prepare('SELECT user_id FROM otaku_cards WHERE user_id = ?').get(req.user.id);
    if (existing) {
        db.prepare(`UPDATE otaku_cards SET template=?, display_name=?, avatar=?, favorite_anime=?, bio=?, quote=?, power=?, speed=?, skill=?, level=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`)
            .run(template || 'spotlight', display_name || '', avatar || '', favorite_anime || '', bio || '', quote || '', p, s, sk, lvl, req.user.id);
    } else {
        db.prepare(`INSERT INTO otaku_cards (user_id, template, display_name, avatar, favorite_anime, bio, quote, power, speed, skill, level) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
            .run(req.user.id, template || 'spotlight', display_name || '', avatar || '', favorite_anime || '', bio || '', quote || '', p, s, sk, lvl);
    }
    const card = db.prepare('SELECT * FROM otaku_cards WHERE user_id = ?').get(req.user.id);
    res.json({ success: true, card });
});

app.get('/api/cards/:username', optionalAuth, (req, res) => {
    const user = db.prepare('SELECT id, username, display_name, avatar, level, xp, bio, role FROM users WHERE username = ?').get(req.params.username);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
    const requesterIsAdmin = req.user && req.user.role === 'admin';
    const viewingSelf = req.user && req.user.id === user.id;
    // Admin cards are hidden from non-admins
    if (user.role === 'admin' && !requesterIsAdmin && !viewingSelf) {
        return res.json({ user: { ...user, display_name: 'ERREUR', avatar: '', level: 0, xp: 0, bio: '' }, card: { error: true, template: 'spotlight', display_name: 'ERREUR', avatar: '', favorite_anime: '---', bio: 'Accès refusé', quote: '---', power: 99999999999999999, speed: 99999999999999999, skill: 99999999999999999, level: 99999999999999999 } });
    }
    const card = db.prepare('SELECT * FROM otaku_cards WHERE user_id = ?').get(user.id);
    if (card && user.role !== 'admin') {
        const s = computeCardStats(user.id);
        card.power = s.power; card.speed = s.speed; card.skill = s.skill;
    }
    res.json({ user, card: card || null });
});

// ============ ADMIN (blocage & suppression) ============
app.put('/api/admin/users/:id/block', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'Impossible de te bloquer toi-même' });
    const user = db.prepare('SELECT is_blocked FROM users WHERE id = ?').get(req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
    const newVal = user.is_blocked ? 0 : 1;
    db.prepare('UPDATE users SET is_blocked = ? WHERE id = ?').run(newVal, req.params.id);
    res.json({ success: true, blocked: !!newVal });
});

app.get('/api/admin/comments', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const comments = db.prepare('SELECT c.*, u.username, p.title AS post_title FROM comments c JOIN users u ON u.id = c.user_id JOIN posts p ON p.id = c.post_id ORDER BY c.created_at DESC LIMIT 100').all();
    res.json(comments);
});

app.delete('/api/admin/comments/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    const c = db.prepare('SELECT post_id FROM comments WHERE id = ?').get(req.params.id);
    db.prepare('DELETE FROM comments WHERE id = ?').run(req.params.id);
    if (c) {
        const count = db.prepare('SELECT COUNT(*) as count FROM comments WHERE post_id = ?').get(c.post_id).count;
        db.prepare('UPDATE posts SET comments_count = ? WHERE id = ?').run(count, c.post_id);
    }
    res.json({ success: true });
});

app.delete('/api/admin/orders/:id', auth, (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accès réservé admin' });
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(req.params.id);
    db.prepare('DELETE FROM orders WHERE id = ?').run(req.params.id);
    res.json({ success: true });
});

// ============ GLOBAL ERROR HANDLER ============
app.use((err, req, res, next) => {
    console.error('❌ Erreur:', err.message || err);
    const status = err.status || 500;
    res.status(status).json({
        error: err.message || 'Erreur interne du serveur',
        ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
    });
});

// ============ SOCKET.IO ============
const onlineCounts = new Map();
function broadcastPresence() {
    io.emit('presence', Array.from(onlineCounts.keys()));
}

io.on('connection', (socket) => {
    console.log('🔌 Client connecté:', socket.id);

    socket.on('join', (userId) => {
        const uid = parseInt(userId);
        if (!uid) return;
        if (socket.userId && socket.userId !== uid) {
            const prev = (onlineCounts.get(socket.userId) || 1) - 1;
            if (prev <= 0) onlineCounts.delete(socket.userId); else onlineCounts.set(socket.userId, prev);
        }
        socket.userId = uid;
        socket.join(`user-${uid}`);
        onlineCounts.set(uid, (onlineCounts.get(uid) || 0) + 1);
        socket.emit('presence', Array.from(onlineCounts.keys()));
        broadcastPresence();
        console.log(`👤 User ${uid} joined room`);
    });

    socket.on('join-room', (roomId) => {
        if (roomId != null) socket.join(`room-${roomId}`);
    });

    socket.on('leave-room', (roomId) => {
        if (roomId != null) socket.leave(`room-${roomId}`);
    });

    socket.on('typing', ({ receiverId, isTyping }) => {
        socket.to(`user-${receiverId}`).emit('user-typing', { userId: socket.userId, isTyping });
    });

    socket.on('room-typing', ({ roomId, username, isTyping }) => {
        if (roomId != null) socket.to(`room-${roomId}`).emit('room-typing', { roomId, username, isTyping });
    });

    socket.on('disconnect', () => {
        if (socket.userId) {
            const left = (onlineCounts.get(socket.userId) || 1) - 1;
            if (left <= 0) onlineCounts.delete(socket.userId); else onlineCounts.set(socket.userId, left);
            broadcastPresence();
        }
        console.log('🔌 Client déconnecté:', socket.id);
    });
});

// ============ SPA FALLBACK ============
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ============ START ============
server.listen(PORT, '0.0.0.0', () => {
    console.log(`
╔══════════════════════════════════════════╗
║       🚀 NEO OTAKUS V2.0 EN LIGNE       ║
╠══════════════════════════════════════════╣
║  📍 http://localhost:${PORT}               ║
║  🔐 Admin: AdminOtaku / admin123        ║
║  📦 SQLite • Socket.IO • JWT Auth       ║
╚══════════════════════════════════════════╝
  `);
});