require("dotenv").config();
const express = require("express");
const session = require("express-session");
const rateLimit = require("express-rate-limit");
const Parser = require("rss-parser");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");
const OpenAI = require("openai");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const parser = new Parser({ timeout: 12000, headers: { "User-Agent": "DailyCurrentAffairs/2.0" } });
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);
const db = new DatabaseSync(path.join(dataDir, "current-affairs.db"));
20:db.exec("PRAGMA journal_mode = WAL;");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bookmarks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 title TEXT NOT NULL,
 link TEXT NOT NULL,
 description TEXT DEFAULT '',
 published_at TEXT DEFAULT '',
 language TEXT DEFAULT 'hi',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(user_id, link),
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS quiz_attempts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER,
 score INTEGER NOT NULL,
 total INTEGER NOT NULL,
 answers_json TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
 secret: process.env.SESSION_SECRET || "change-this-development-secret",
 resave: false,
 saveUninitialized: false,
 cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/", rateLimit({ windowMs: 60 * 1000, limit: 90, standardHeaders: true, legacyHeaders: false }));

const categories = {
 all: { hi: "भारत और विश्व की आज की महत्वपूर्ण खबरें", en: "India and world latest current affairs" },
 national: { hi: "भारत राष्ट्रीय समाचार सरकार नीति", en: "India national news government policy" },
 international: { hi: "अंतरराष्ट्रीय विश्व समाचार", en: "international world news" },
 economy: { hi: "भारत अर्थव्यवस्था व्यापार बजट बैंकिंग", en: "India economy business budget banking" },
 science: { hi: "विज्ञान प्रौद्योगिकी अंतरिक्ष पर्यावरण", en: "science technology space environment" },
 sports: { hi: "भारत खेल समाचार टूर्नामेंट", en: "India sports tournament news" },
 education: { hi: "शिक्षा परीक्षा सरकारी योजना नियुक्ति", en: "India education exams government schemes appointments" },
 awards: { hi: "भारत पुरस्कार सम्मान नियुक्तियां", en: "India awards honours appointments" }
};
const cache = new Map();
const refreshMs = Math.max(5, Number(process.env.NEWS_REFRESH_MINUTES || 15)) * 60 * 1000;

function safeUser(req) {
 return req.session.user ? { id: req.session.user.id, name: req.session.user.name, email: req.session.user.email } : null;
}
function requireAuth(req, res, next) {
 if (!req.session.user) return res.status(401).json({ error: "इस सुविधा के लिए पहले लॉगिन करें / Please log in first." });
 next();
}
function cleanText(v, max=500) { return String(v || "").trim().slice(0, max); }

app.get("/api/me", (req, res) => res.json({ user: safeUser(req), aiEnabled: Boolean(openai) }));

app.post("/api/register", async (req, res) => {
 const name = cleanText(req.body.name, 70);
 const email = cleanText(req.body.email, 150).toLowerCase();
 const password = String(req.body.password || "");
 if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8)
   return res.status(400).json({ error: "नाम, सही ईमेल और कम से कम 8 अक्षर का पासवर्ड दें. / Enter name, valid email and password (8+ characters)." });
 try {
   const hash = await bcrypt.hash(password, 12);
   const info = db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name,email,hash);
   req.session.user = { id: Number(info.lastInsertRowid), name, email };
   res.json({ user: safeUser(req) });
 } catch (e) {
   res.status(409).json({ error: "यह ईमेल पहले से पंजीकृत है. / Email already registered." });
 }
});
app.post("/api/login", async (req,res) => {
 const email = cleanText(req.body.email,150).toLowerCase();
 const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
 if (!row || !(await bcrypt.compare(String(req.body.password || ""), row.password_hash)))
   return res.status(401).json({ error: "ईमेल या पासवर्ड गलत है. / Invalid email or password." });
 req.session.user = { id: row.id, name: row.name, email: row.email };
 res.json({ user: safeUser(req) });
});
app.post("/api/logout", (req,res) => req.session.destroy(() => res.json({ ok: true })));

app.get("/api/news", async (req,res) => {
 const category = categories[req.query.category] ? req.query.category : "all";
 const lang = req.query.lang === "en" ? "en" : "hi";
 const key = category + ":" + lang;
 if (cache.has(key) && Date.now()-cache.get(key).time < refreshMs) return res.json(cache.get(key).data);
 try {
   const q = encodeURIComponent(categories[category][lang]);
   const locale = lang === "hi" ? "hl=hi-IN&gl=IN&ceid=IN:hi" : "hl=en-IN&gl=IN&ceid=IN:en";
   const feed = await parser.parseURL(`https://news.google.com/rss/search?q=${q}&${locale}`);
   const articles = (feed.items || []).slice(0,50).map(item => ({
     title: cleanText(item.title,300),
     description: cleanText(item.contentSnippet || item.content || "",900),
     link: item.link || "",
     publishedAt: item.isoDate || item.pubDate || "",
     source: cleanText(item.creator || item.source || "News source",100)
   })).filter(x => x.title && x.link);
   const result = { category, language: lang, updatedAt: new Date().toISOString(), articles };
   cache.set(key,{time:Date.now(),data:result});
   res.json(result);
 } catch (e) {
   console.error("RSS error:", e.message);
   res.status(502).json({ error: "समाचार स्रोत अभी उपलब्ध नहीं है. कुछ देर बाद पुनः प्रयास करें. / News feed temporarily unavailable." });
 }
});

app.get("/api/bookmarks", requireAuth, (req,res) => {
 const rows = db.prepare("SELECT id,title,link,description,published_at AS publishedAt,language FROM bookmarks WHERE user_id=? ORDER BY id DESC").all(req.session.user.id);
 res.json({ bookmarks: rows });
});
app.post("/api/bookmarks", requireAuth, (req,res) => {
 const title=cleanText(req.body.title,300), link=cleanText(req.body.link,1000);
 if (!title || !/^https?:\/\//i.test(link)) return res.status(400).json({error:"Valid title and URL required."});
 try {
  db.prepare("INSERT INTO bookmarks(user_id,title,link,description,published_at,language) VALUES(?,?,?,?,?,?)")
   .run(req.session.user.id,title,link,cleanText(req.body.description,900),cleanText(req.body.publishedAt,80),req.body.language==="en"?"en":"hi");
  res.json({ok:true});
 } catch { res.status(409).json({error:"यह खबर पहले से सेव है. / Already saved."}); }
});
app.delete("/api/bookmarks/:id", requireAuth, (req,res) => {
 db.prepare("DELETE FROM bookmarks WHERE id=? AND user_id=?").run(Number(req.params.id),req.session.user.id);
 res.json({ok:true});
});

const quizFallback = [
 {q:"भारत का संविधान कब लागू हुआ? / When did the Constitution of India come into effect?", options:["15 अगस्त 1947","26 जनवरी 1950","26 नवंबर 1949","2 अक्टूबर 1950"], answer:1, explanation:"संविधान 26 जनवरी 1950 को लागू हुआ। / It came into effect on 26 January 1950."},
 {q:"भारतीय रिज़र्व बैंक का मुख्यालय कहाँ है? / Where is RBI headquarters?", options:["नई दिल्ली / New Delhi","कोलकाता / Kolkata","मुंबई / Mumbai","चेन्नई / Chennai"], answer:2, explanation:"RBI का मुख्यालय मुंबई में है। / RBI is headquartered in Mumbai."},
 {q:"संयुक्त राष्ट्र दिवस कब मनाया जाता है? / When is United Nations Day?", options:["24 अक्टूबर / 24 October","5 जून / 5 June","10 दिसंबर / 10 December","21 जून / 21 June"], answer:0, explanation:"संयुक्त राष्ट्र दिवस 24 अक्टूबर को मनाया जाता है। / UN Day is observed on 24 October."},
 {q:"भारत का पहला उपग्रह कौन-सा था? / What was India's first satellite?", options:["भास्कर / Bhaskara","आर्यभट्ट / Aryabhata","रोहिणी / Rohini","इनसैट / INSAT"], answer:1, explanation:"आर्यभट्ट भारत का पहला उपग्रह था। / Aryabhata was India's first satellite."},
 {q:"विश्व पर्यावरण दिवस कब है? / When is World Environment Day?", options:["22 अप्रैल / 22 April","5 जून / 5 June","16 सितंबर / 16 September","2 फरवरी / 2 February"], answer:1, explanation:"विश्व पर्यावरण दिवस 5 जून को मनाया जाता है। / World Environment Day is observed on 5 June."}
];
app.get("/api/quiz", async (req,res) => {
 const lang=req.query.lang==="en"?"en":"hi";
 if (!openai) return res.json({questions:quizFallback, source:"static-fallback"});
 try {
  const prompt = `Create exactly 10 multiple-choice questions for Indian competitive exam current affairs/general awareness practice. Language: ${lang==="hi"?"Hindi with English terms where useful":"English"}. Focus on stable general knowledge and major current affairs; do not invent recent facts. Return ONLY JSON: {"questions":[{"q":"...","options":["...","...","...","..."],"answer":0,"explanation":"..."}]}. answer must be index 0-3.`;
  const completion=await openai.chat.completions.create({model:process.env.OPENAI_MODEL||"gpt-4o-mini",temperature:0.4,response_format:{type:"json_object"},messages:[{role:"system",content:"You are an exam question writer. Accuracy matters; if uncertain, use established facts."},{role:"user",content:prompt}]});
  const parsed=JSON.parse(completion.choices[0].message.content);
  const questions=(parsed.questions||[]).filter(q=>q.q && Array.isArray(q.options) && q.options.length===4 && Number.isInteger(q.answer) && q.answer>=0 && q.answer<4).slice(0,10);
  res.json({questions:questions.length?questions:quizFallback,source:questions.length?"ai":"fallback"});
 } catch(e) { console.error("Quiz AI error:",e.message); res.json({questions:quizFallback,source:"fallback"}); }
});
app.post("/api/quiz/submit", (req,res) => {
 const score=Math.max(0,Math.min(100,Number(req.body.score)||0));
 const total=Math.max(0,Math.min(100,Number(req.body.total)||0));
 const answers=JSON.stringify(Array.isArray(req.body.answers)?req.body.answers.slice(0,50):[]);
 db.prepare("INSERT INTO quiz_attempts(user_id,score,total,answers_json) VALUES(?,?,?,?)")
  .run(req.session.user?.id || null,score,total,answers);
 res.json({ok:true});
});
app.get("/api/quiz/history", requireAuth, (req,res) => {
 const attempts=db.prepare("SELECT score,total,created_at AS date FROM quiz_attempts WHERE user_id=? ORDER BY id DESC LIMIT 20").all(req.session.user.id);
 res.json({attempts});
});

app.post("/api/ai/summarize", async (req,res) => {
 if (!openai) return res.status(503).json({error:"AI summary के लिए .env में OPENAI_API_KEY जोड़ें. / Add OPENAI_API_KEY to .env."});
 const title=cleanText(req.body.title,300), description=cleanText(req.body.description,2500);
 const lang=req.body.lang==="en"?"English":"Hindi";
 if (!title) return res.status(400).json({error:"News title required."});
 try {
  const completion=await openai.chat.completions.create({
   model:process.env.OPENAI_MODEL||"gpt-4o-mini",temperature:0.3,
   messages:[
    {role:"system",content:`You are a careful current-affairs study assistant. Respond in ${lang}. Use only facts in the supplied text. If details are missing, say so. Clearly separate summary, exam relevance and key facts. Never fabricate dates, figures or claims.`},
    {role:"user",content:`Summarize this news for Indian competitive-exam preparation. Include: (1) short summary, (2) why it matters, (3) 3 key points, (4) one possible MCQ with answer. Title: ${title}\nText: ${description}`}
   ]
  });
  res.json({summary:completion.choices[0].message.content});
 } catch(e) { console.error(e.message); res.status(502).json({error:"AI summary unavailable right now."}); }
});

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`Daily Current Affairs AI running at http://localhost:${PORT}`));
