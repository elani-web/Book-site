import express from "express";
import bodyParser from "body-parser";
import passport from "passport";
import { Strategy } from "passport-local";
import flash from "connect-flash";
import session from "express-session";
import pgSession from "connect-pg-simple";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import axios from "axios";
import { Pool } from "pg";

dotenv.config();

const app = express();
const port = 3000;
const saltRounds = 10;

app.set('view engine', 'ejs');
app.set('trust proxy', true);

// PostgreSQL database connection
const db = new Pool({
  user: process.env.PG_USER,
  host: process.env.PG_HOST,
  database: process.env.PG_DATABASE,
  password: process.env.PG_PASSWORD,
  port: process.env.PG_PORT,
});

db.on('connect', () => {
  console.log('Connected to PostgreSQL database');
});

db.on('error', (err) => {
  console.error('Database connection error:', err);
});

db.query('SELECT 1')
  .then((result) => {
    console.log('Database connection test successful');
  })
  .catch((err) => {
    console.error('Database connection test failed:', err);
  });

const PgSession = pgSession(session);

// Session configuration
app.use(
  session({
    store: new PgSession({
      pool: db,
      tableName: 'session',
      createTableIfMissing: true,
    }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false,
      sameSite: 'Lax',
    },
  })
);

db.on('error', (err) => {
  console.error('Database connection error:', err);
});

app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static("public"));
app.use(passport.initialize());
app.use(passport.session());
app.use(flash());

app.get("/", (req, res) => {
  res.render("home.ejs");
});

app.get("/login", (req, res) => {
  res.render("login.ejs" , { messages: {error: req.flash('error')}});
});

app.get("/register", (req, res) => {
  res.render("register.ejs");
});


app.get("/bookstore", async (req, res) => {
  const isDefault = !req.query.q;
  const query = req.query.q || "fiction";

  try {
    const response = await axios.get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${isDefault ? 40 : 8}`,
      { timeout: 15000 }
    );

    let books = response.data.docs;

    if (isDefault) {
      books = [...books];

      for (let i = books.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [books[i], books[j]] = [books[j], books[i]];
      }
    }

    books = books.slice(0, 8);

    res.render("bookstore", { books });

  } catch (error) {
    console.error("Open Library error:", error.message);

    res.status(503).send(
      "Book discovery is temporarily unavailable. Please try again shortly."
    );
  }
});


app.get("/book/:book_id", async (req, res) => {
  const bookId = req.params.book_id;
  try {
    const response = await axios.get(`https://openlibrary.org/works/${bookId}.json`);
    const bookData = response.data;
   // Fetch author data
    const authorKey = bookData.authors[0].author.key;
    const authorResponse = await axios.get(`https://openlibrary.org${authorKey}.json`);
    const authorName = authorResponse.data.name;
   // Fetch reviews from database
    const reviewResult = await db.query(
      "SELECT * FROM reviews WHERE book_id = $1 ORDER BY created_at DESC",
      [bookId]
    );
    let shelfResult = null;

    if (req.isAuthenticated()) {
  shelfResult = await db.query(
    "SELECT status FROM reading_shelf WHERE user_id = $1 AND book_id = $2",
    [req.user.id, bookId]
  );
}
   // Render the review template with the book data, author name, and reviews
   res.render("review", {
     book: bookData,
     author: authorName,
     reviews: reviewResult.rows,
     currentUser: req.user,
     shelfStatus: shelfResult ? shelfResult.rows[0]?.status : null
});
  } catch (error) {
    console.error(`Error fetching book with ID ${bookId}:`, error);
    res.status(500).send('Error fetching book');
  }
});

app.post("/bookstore/review", async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.redirect("/login");
  }

  const { book_id, thoughts, rating } = req.body;
  const bookId = book_id.replace("/works/", "");

  try {
    await db.query(
      `INSERT INTO reviews (book_id, review_text, rating, user_id)
       VALUES ($1, $2, $3, $4)`,
      [bookId, thoughts, rating, req.user.id]
    );

    res.redirect(`/book/${bookId}`);
  } catch (err) {
    console.error(err);
    res.status(500).send("Error creating review");
  }
});

app.patch('/reviews/:reviewId', async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Please log in first." });
  }

  const reviewId = req.params.reviewId;
  const newReviewText = req.body.review_text;

  try {
    const result = await db.query(
      `UPDATE reviews
       SET review_text = $1
       WHERE id = $2 AND user_id = $3`,
      [newReviewText, reviewId, req.user.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: "Review not found or you don't have permission to edit it."
      });
    }

    res.json({ message: "Review updated successfully" });

  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error updating review" });
  }
});

app.get("/logout", (req, res) => {
  req.logout(function (err) {
    if (err) {
      return next(err);
    }
    res.redirect("/");
  });
});

app.get('/reviews/:reviewId/edit', async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.redirect("/login");
  }

  const reviewId = req.params.reviewId;

  try {
    const reviewResult = await db.query(
      "SELECT * FROM reviews WHERE id = $1 AND user_id = $2",
      [reviewId, req.user.id]
    );

    if (reviewResult.rows.length === 0) {
      return res.status(404).send("Review not found or access denied.");
    }

    const review = reviewResult.rows[0];
    const bookId = review.book_id;

    const response = await axios.get(
      `https://openlibrary.org/works/${bookId}.json`
    );

    const book = response.data;

    res.render('edit-review', { review, book });

  } catch (error) {
    console.error(error);
    res.status(500).send('Error fetching review');
  }
});

app.get("/search", async (req, res) => {
  try {
    const query = req.query.q;
    const results = await db.query(`
      SELECT books.id, books.title, authors.name AS author_name 
      FROM books 
      JOIN authors ON books.author_id = authors.id 
      WHERE books.title LIKE $1 OR authors.name LIKE $1
    `, [`%${query}%`]);
    res.json(results.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error occurred during search" });
  }
});

app.post(
  "/login",
  (req, res, next) => {
    console.log("POST /login reached!");
    next();
  },
  passport.authenticate("local", {
    successRedirect: "/library",
    failureRedirect: "/login",
    failureFlash: true,
  })
);
app.post("/register", async (req, res) => {
  const email = req.body.username;
  const password = req.body.password;

  try {
    const checkResult = await db.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);

    if (checkResult.rows.length > 0) {
      req.redirect("/login");
    } else {
      bcrypt.hash(password, saltRounds, async (err, hash) => {
        if (err) {
          console.error("Error hashing password:", err);
        } else {
          const result = await db.query(
            "INSERT INTO users (email, password) VALUES ($1, $2) RETURNING *",
            [email, hash]
          );
          const user = result.rows[0];
          req.login(user, (err) => {
            console.log("success");
            res.redirect("/bookstore");
          });
        }
      });
    }
  } catch (err) {
    console.log(err);
  }
});

app.post("/bookstore/review", async (req, res) => {
  const { book_id, thoughts, rating } = req.body;
  const user_id = req.body.user_id || 0;
  try {
    const result = await db.query(
      "INSERT INTO reviews (book_id, review_text, rating, user_id) VALUES ($1, $2, $3, $4)",
      [book_id, thoughts, rating, user_id]
    );
    res.redirect("/bookstore");
  } catch (err) {
    console.log(err);
    res.status(500).send("Error creating review");
  }
});

app.post("/reviews/:reviewId/edit", async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.redirect("/login");
  }

  const reviewId = req.params.reviewId;
  const { thoughts, rating } = req.body;

  try {
    const result = await db.query(
      `UPDATE reviews
       SET review_text = $1, rating = $2
       WHERE id = $3 AND user_id = $4`,
      [thoughts, rating, reviewId, req.user.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).send("Review not found or access denied.");
    }

    res.redirect(`/book/${req.body.book_id}`);

  } catch (err) {
    console.error(err);
    res.status(500).send("Error updating review");
  }
});

app.post("/reading-shelf", async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.redirect("/login");
  }

  const { book_id, status } = req.body;

  const bookId = book_id.replace("/works/", "");

  try {
    await db.query(
      `INSERT INTO reading_shelf (user_id, book_id, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, book_id)
       DO UPDATE SET status = EXCLUDED.status`,
      [req.user.id, bookId, status]
    );

    res.redirect(`/book/${bookId}`);

  } catch (error) {
    console.error(error);
    res.status(500).send("Error saving book to reading shelf");
  }
});

app.get("/library", async (req, res) => {
  if (!req.isAuthenticated()) {
    return res.redirect("/login");
  }

  try {
    const result = await db.query(
      `SELECT * FROM reading_shelf
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );

    const books = await Promise.all(
      result.rows.map(async (item) => {
        try {
          const response = await axios.get(
            `https://openlibrary.org/works/${item.book_id}.json`
          );

          return {
            ...item,
            title: response.data.title,
            cover: response.data.covers?.[0]
          };
        } catch (error) {
          console.error("Error fetching book:", error);
          return {
            ...item,
            title: "Book information unavailable",
            cover: null
          };
        }
      })
    );

    res.render("library", { books });

  } catch (error) {
    console.error(error);
    res.status(500).send("Error loading your library");
  }
});

passport.use(
  new Strategy(async function verify(username, password, cb) {
    try {
      const result = await db.query("SELECT * FROM users WHERE email = $1 ", [
        username,
      ]);
      if (result.rows.length > 0) {
        const user = result.rows[0];
        const storedHashedPassword = user.password;
        bcrypt.compare(password, storedHashedPassword, (err, valid) => {
          if (err) {
            //Error with password check
            console.error("Error comparing passwords:", err);
            return cb(err);
          } else {
            if (valid) {
              //Passed password check
              return cb(null, user);
            } else {
              //Did not pass password check
              return cb(null, false, {message: "Invalid credentials."});
            }
          }
        });
      } else {
        return cb(null, false, { message:"User not found"});
      }
    } catch (err) {
      console.log(err);
    }
  })
);

passport.serializeUser((user, cb) => {
  cb(null, user);
});
passport.deserializeUser((user, cb) => {
  cb(null, user);
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
