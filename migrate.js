import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const db = new Pool({
  user: process.env.PG_USER,
  host: process.env.PG_HOST,
  database: process.env.PG_DATABASE,
  password: process.env.PG_PASSWORD,
  port: process.env.PG_PORT,
});

db.on('error', (err) => {
  console.error('Database connection error:', err);
  process.exit(1);
});

const queries = [
  {
    query: `
      CREATE TABLE IF NOT EXISTS session (
        sid VARCHAR PRIMARY KEY,
        sess JSONB NOT NULL,
        expire TIMESTAMP NOT NULL
      );
    `,
    message: 'Creating session table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) NOT NULL,
        password VARCHAR(255) NOT NULL
      );
    `,
    message: 'Creating users table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS authors (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        bio TEXT
      );
    `,
    message: 'Creating authors table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS genres (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL
      );
    `,
    message: 'Creating genres table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS books (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        author_id INTEGER NOT NULL,
        publication_date DATE,
        description TEXT,
        FOREIGN KEY (author_id) REFERENCES authors(id)
      );
    `,
    message: 'Creating books table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS book_genres (
        book_id INTEGER NOT NULL,
        genre_id INTEGER NOT NULL,
        PRIMARY KEY (book_id, genre_id),
        FOREIGN KEY (book_id) REFERENCES books(id),
        FOREIGN KEY (genre_id) REFERENCES genres(id)
      );
    `,
    message: 'Creating book_genres table...',
  },
  {
    query: `
      CREATE TABLE IF NOT EXISTS reviews (
        id SERIAL PRIMARY KEY,
        book_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        rating INTEGER NOT NULL,
        review TEXT,
        FOREIGN KEY (book_id) REFERENCES books(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
    `,
    message: 'Creating reviews table...',
  },
];

async function runMigrations() {
  try {
    await db.query('SELECT 1'); // test the connection
    console.log('Database connection successful!');

    for (const { query, message } of queries) {
      console.log(message);
      await db.query(query);
      console.log('Table created successfully!');
    }
    console.log('All migrations completed successfully!');
  } catch (err) {
    console.error('Migration error:', err);
  } finally {
    db.end();
  }
}

runMigrations();