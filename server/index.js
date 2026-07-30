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

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'neo-otakus-secret-key-2024-ultimate';

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Ensure upload directories
const uploadsDir = path.join(__dirname, '..', 'uploads');
const videoDir = path.join(uploadsDir, 'videos');
const imagesDir = path.join(uploadsDir, 'images');
const avatarsDir = path.join(uploadsDir, 'avatars');
fs.mkdirSync(videoDir, { recursive: true });
fs.mkdirSync(imagesDir, { recursive: true });
fs.mkdirSync(avatarsDir, { recursive: true });
fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });

// Multer config
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        if (file.fieldname === 'avatar') cb(null, avatarsDir);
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
        req.user = jwt.verify(token, JWT_SECRET);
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
    db.prepare('UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE id = ?').run(user.id);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user.id, username: user.username, email: user.email, display_name: user.display_name, avatar: user.avatar, bio: user.bio, role: user.role, xp: user.xp, level: user.level }, token });
});

app.get('/api/auth/me', auth, (req, res) => {
    const user = db.prepare('SELECT id, username, email, display_name, avatar, banner, bio, role, xp, level, created_at FROM users WHERE id = ?').get(req.user.id);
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

app.put('/api/users/profile', auth, upload.single('avatar'), (req, res) =>