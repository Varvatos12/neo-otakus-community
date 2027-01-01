const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const fs = require('fs');
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const dbPath = path.join(dataDir, 'neootakus.db');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(dbPath);

// Enable WAL mode
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    display_name TEXT,
    bio TEXT DEFAULT '',
    avatar TEXT DEFAULT 'https://api.dicebear.com/7.x/bottts/svg?seed=default',
    banner TEXT DEFAULT '',
    role TEXT DEFAULT 'member',
    xp INTEGER DEFAULT 0,
    level INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT DEFAULT 'text',
    title TEXT NOT NULL,
    content TEXT,
    video_url TEXT,
    image_url TEXT,
    tags TEXT DEFAULT '',
    likes_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    shares_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    is_read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user1_id INTEGER NOT NULL,
    user2_id INTEGER NOT NULL,
    last_message TEXT,
    last_message_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    unread_count INTEGER DEFAULT 0,
    FOREIGN KEY (user1_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (user2_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    price REAL NOT NULL,
    category TEXT DEFAULT 'figurine',
    image_url TEXT,
    stock INTEGER DEFAULT 0,
    is_featured INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS cart (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER DEFAULT 1,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    total REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS game_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game_type TEXT NOT NULL,
    score INTEGER NOT NULL,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS music_library (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    artist TEXT,
    album TEXT,
    anime TEXT,
    url TEXT NOT NULL,
    duration INTEGER DEFAULT 0,
    cover_url TEXT,
    plays_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS follows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    follower_id INTEGER NOT NULL,
    following_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    room_type TEXT DEFAULT 'group',
    icon TEXT DEFAULT '💬',
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS chat_room_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT DEFAULT 'member',
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(room_id, user_id),
    FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_room_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    message_type TEXT DEFAULT 'text',
    content TEXT DEFAULT '',
    media_url TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS message_reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    emoji TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(scope, message_id, user_id, emoji),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// Add chat media columns to existing databases
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('messages', 'message_type', "TEXT DEFAULT 'text'");
ensureColumn('messages', 'media_url', "TEXT DEFAULT ''");
ensureColumn('chat_room_members', 'last_read_message_id', 'INTEGER DEFAULT 0');
ensureColumn('users', 'preferences', "TEXT DEFAULT '{}'");

// Seed default admin
const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('AdminOtaku');
if (!adminExists) {
    const hash = bcrypt.hashSync('admin123', 10);
    db.prepare('INSERT INTO users (username, email, password, display_name, role, avatar) VALUES (?, ?, ?, ?, ?, ?)').run(
        'AdminOtaku', 'admin@neootakus.com', hash, '👑 Admin Otaku', 'admin',
        'https://api.dicebear.com/7.x/bottts/svg?seed=admin'
    );
}

// Seed demo products
const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
if (productCount === 0) {
    const products = [
        ['Figurine Naruto Sennin', 'Figurine de collection Naruto mode Sage', 29.99, 'figurine', 'https://picsum.photos/seed/naruto/400/400', 50, 1],
        ['Poster One Piece Wano', 'Poster géant Arc Wano', 14.99, 'poster', 'https://picsum.photos/seed/onepiece/400/400', 100, 1],
        ['Mug Sharingan', 'Mug thermochromique Sharingan', 12.99, 'accessoire', 'https://picsum.photos/seed/sharingan/400/400', 200, 0],
        ['T-Shirt Attack on Titan', 'T-shirt Scout Regiment', 24.99, 'vetement', 'https://picsum.photos/seed/aot/400/400', 75, 1],
        ['Keychain Pikachu', 'Porte-clés Pokémon lumineux', 6.99, 'accessoire', 'https://picsum.photos/seed/pikachu/400/400', 300, 0],
        ['Figurine Gojo Satoru', 'Figurine Jujutsu Kaisen Gojo', 34.99, 'figurine', 'https://picsum.photos/seed/gojo/400/400', 40, 1],
        ['Poster Demon Slayer', 'Poster Tanjiro vs Rui', 14.99, 'poster', 'https://picsum.photos/seed/demonslayer/400/400', 80, 0],
        ['Bracelet Akatsuki', 'Bracelet cuir nuages rouges', 9.99, 'accessoire', 'https://picsum.photos/seed/akatsuki/400/400', 150, 0]
    ];
    const stmt = db.prepare('INSERT INTO products (name, description, price, category, image_url, stock, is_featured) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const p of products) stmt.run(...p);
}

// Seed demo music
const musicCount = db.prepare('SELECT COUNT(*) as count FROM music_library').get().count;
if (musicCount === 0) {
    const music = [
        ['Blue Bird', 'Ikimono Gakari', 'Naruto Shippuden', 'Naruto', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3', 180, 'https://picsum.photos/seed/narutomusic/200/200'],
        ['Guren no Yumiya', 'Linked Horizon', 'Attack on Titan', 'Attack on Titan', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3', 210, 'https://picsum.photos/seed/aotmusic/200/200'],
        ['Kaikai Kitan', 'Eve', 'Jujutsu Kaisen', 'Jujutsu Kaisen', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3', 200, 'https://picsum.photos/seed/jjkmusic/200/200'],
        ['Unravel', 'TK from Ling Tosite Sigure', 'Tokyo Ghoul', 'Tokyo Ghoul', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3', 240, 'https://picsum.photos/seed/tokyoghoul/200/200'],
        ['We Are!', 'Hiroshi Kitadani', 'One Piece', 'One Piece', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-5.mp3', 260, 'https://picsum.photos/seed/onepiecemusic/200/200'],
        ['Silhouette', 'Kana-Boon', 'Naruto Shippuden', 'Naruto', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-6.mp3', 190, 'https://picsum.photos/seed/narutomusic2/200/200'],
        ['Again', 'Yui', 'Fullmetal Alchemist', 'Fullmetal Alchemist', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-7.mp3', 220, 'https://picsum.photos/seed/fma/200/200'],
        ['Crossing Field', 'LiSA', 'Sword Art Online', 'Sword Art Online', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-8.mp3', 240, 'https://picsum.photos/seed/sao/200/200']
    ];
    const stmt = db.prepare('INSERT INTO music_library (title, artist, anime, album, url, duration, cover_url) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const m of music) stmt.run(...m);
}

// Seed demo community (users + posts + comments) for an alive feed
const postCount = db.prepare('SELECT COUNT(*) as count FROM posts').get().count;
if (postCount === 0) {
    const demoUsers = [
        ['SakuraChan', 'sakura@neootakus.com', 'Sakura-chan 🌸', 'Otaku depuis toujours. Reine des openings et du fan art.', 'https://api.dicebear.com/7.x/bottts/svg?seed=sakura', 420, 5],
        ['LuffyKing', 'luffy@neootakus.com', 'LuffyKing 🏴‍☠️', 'Le One Piece est réel. Team Mugiwara.', 'https://api.dicebear.com/7.x/bottts/svg?seed=luffy', 310, 4],
        ['GojoSensei', 'gojo@neootakus.com', 'GojoSensei 👁️', 'Le plus fort. Les théories JJK, c\'est ma vie.', 'https://api.dicebear.com/7.x/bottts/svg?seed=gojo', 260, 3],
        ['MikuFan', 'miku@neootakus.com', 'MikuFan 🎤', 'Playlists OST, Vocaloid et AMV.', 'https://api.dicebear.com/7.x/bottts/svg?seed=miku', 150, 2]
    ];
    const userIds = {};
    const demoHash = bcrypt.hashSync('otaku123', 10);
    for (const u of demoUsers) {
        const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(u[0]);
        if (existing) { userIds[u[0]] = existing.id; continue; }
        const r = db.prepare('INSERT INTO users (username, email, password, display_name, bio, avatar, xp, level) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(u[0], u[1], demoHash, u[2], u[3], u[4], u[5], u[6]);
        userIds[u[0]] = r.lastInsertRowid;
    }

    const demoPosts = [
        ['SakuraChan', 'text', '🌸 Top 5 des openings les plus mythiques', 'Blue Bird, Guren no Yumiya, Unravel... Balance ton classement en commentaire ! Perso le numéro 1 ne bouge jamais. 🎧', '', '', 'musique,top5,shonen', 128, 2, '-45 minutes'],
        ['LuffyKing', 'text', '🏴‍☠️ Théorie : le One Piece serait-il...', 'Et si le trésor de Roger n\'était pas un objet mais une promesse ? Je relis tous les indices de l\'arc Wano et ça tient debout.', '', '', 'onepiece,theorie,shonen', 214, 3, '-2 hours'],
        ['GojoSensei', 'text', '👁️ Gojo vs Sukuna : le vrai verdict', 'Sans spoiler, on en parle ? Le combat le plus attendu du siècle mérite une vraie analyse.', '', '', 'jjk,shonen,theorie', 342, 4, '-5 hours'],
        ['MikuFan', 'video', '🎬 AMV — Sakura Dreams', 'Mon dernier montage sur les plus belles scènes de sakura de l\'anime. Enjoy ! 🌸', '', '', 'amv,fanart,musique', 96, 1, '-8 hours'],
        ['SakuraChan', 'text', '🎨 Fan art de la semaine : Sakura-chan', 'Trois heures de dessin, beaucoup de pétales. J\'espère qu\'elle vous plaît ! ✿', '', '', 'fanart,isekai,shonen', 187, 2, '-1 day']
    ];
    const postStmt = db.prepare('INSERT INTO posts (user_id, type, title, content, video_url, image_url, tags, likes_count, comments_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime(\'now\', ?))');
    const postIds = {};
    for (const p of demoPosts) {
        const r = postStmt.run(userIds[p[0]], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9]);
        postIds[p[0] + '|' + p[2]] = r.lastInsertRowid;
    }

    const demoComments = [
        ['LuffyKing', 'SakuraChan', '🌸 Top 5 des openings les plus mythiques', 'Blue Bird en premier, c\'est indiscutable 🔥'],
        ['GojoSensei', 'SakuraChan', '🌸 Top 5 des openings les plus mythiques', 'Guren no Yumiya mérite le podium !'],
        ['SakuraChan', 'LuffyKing', '🏴‍☠️ Théorie : le One Piece serait-il...', 'Cette théorie est folle, j\'adhère 🤯'],
        ['GojoSensei', 'LuffyKing', '🏴‍☠️ Théorie : le One Piece serait-il...', 'Luffy roi des pirates, c\'est écrit 🏴‍☠️'],
        ['MikuFan', 'GojoSensei', '👁️ Gojo vs Sukuna : le vrai verdict', 'Question difficile : qui gagne selon toi ?'],
        ['MikuFan', 'LuffyKing', '🏴‍☠️ Théorie : le One Piece serait-il...', 'Je valide, vivement le prochain chapitre.'],
        ['MikuFan', 'GojoSensei', '👁️ Gojo vs Sukuna : le vrai verdict', 'Team Gojo jusqu\'au bout 👑'],
        ['SakuraChan', 'GojoSensei', '👁️ Gojo vs Sukuna : le vrai verdict', 'Analyse parfaite, j\'ai eu des frissons !'],
        ['LuffyKing', 'GojoSensei', '👁️ Gojo vs Sukuna : le vrai verdict', 'Le combat du siècle, hâte de le revoir.'],
        ['GojoSensei', 'MikuFan', '🎬 AMV — Sakura Dreams', 'Le montage est incroyable, bravo ! 🎬'],
        ['SakuraChan', 'SakuraChan', '🎨 Fan art de la semaine : Sakura-chan', 'Trois heures bien investies 🌸'],
        ['MikuFan', 'SakuraChan', '🎨 Fan art de la semaine : Sakura-chan', 'Magnifique, les couleurs sont top !']
    ];
    const commentStmt = db.prepare('INSERT INTO comments (user_id, post_id, content) VALUES (?, ?, ?)');
    for (const c of demoComments) {
        commentStmt.run(userIds[c[0]], postIds[c[1] + '|' + c[2]], c[3]);
    }
}

// Seed public chat rooms with a few messages
const roomCount = db.prepare('SELECT COUNT(*) as count FROM chat_rooms').get().count;
if (roomCount === 0) {
    const findUser = (username) => db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    const rooms = [
        ['Général Otaku', 'Parle anime, manga et tout ce qui te passe par la tête.', 'public', '🌸'],
        ['Théories & Spoilers', 'Les meilleures théories et débats, attention aux spoilers !', 'public', '🔥'],
        ['Fan Art & AMV', 'Partage tes dessins, montages et créations.', 'public', '🎨']
    ];
    const roomIds = {};
    for (const r of rooms) {
        const res = db.prepare('INSERT INTO chat_rooms (name, description, room_type, icon, created_by) VALUES (?, ?, ?, ?, ?)').run(r[0], r[1], r[2], r[3], admin ? admin.id : null);
        roomIds[r[0]] = res.lastInsertRowid;
    }
    const seedMessages = [
        ['Général Otaku', 'SakuraChan', 'Bienvenue dans le salon général ! 🌸 Ici on parle de tout et de rien autour de l\'anime.', '-2 hours'],
        ['Général Otaku', 'LuffyKing', 'Salut tout le monde ! Vous regardez quoi en ce moment ?', '-90 minutes'],
        ['Général Otaku', 'GojoSensei', 'Je me refais Jujutsu Kaisen pour la troisième fois 👁️', '-60 minutes'],
        ['Général Otaku', 'MikuFan', 'Blue Bird en boucle dans la playlist OST 🎵', '-30 minutes'],
        ['Théories & Spoilers', 'GojoSensei', 'Qui a une théorie solide sur la fin de One Piece ?', '-3 hours'],
        ['Théories & Spoilers', 'LuffyKing', 'Le trésor est réel, je vous le dis 🏴‍☠️', '-2 hours'],
        ['Fan Art & AMV', 'MikuFan', 'Postez ici vos derniers dessins et montages ! 🎨', '-5 hours'],
        ['Fan Art & AMV', 'SakuraChan', 'J\'ai hâte de voir vos créations ✿', '-4 hours']
    ];
    const msgStmt = db.prepare("INSERT INTO chat_room_messages (room_id, user_id, message_type, content, created_at) VALUES (?, ?, 'text', ?, datetime('now', ?))");
    for (const m of seedMessages) {
        const u = findUser(m[1]);
        if (!u) continue;
        msgStmt.run(roomIds[m[0]], u.id, m[2], m[3]);
    }
}

module.exports = db;