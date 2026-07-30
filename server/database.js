const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const dbPath = path.join(__dirname, '..', 'data', 'neootakus.db');
const fs = require('fs');
fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });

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
`);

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

module.exports = db;