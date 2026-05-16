const fs = require("fs");
const path = require("path");

const DB_DIR = path.join(__dirname, "..", "storage");
const DB_FILE = path.join(DB_DIR, "db.json");

const INITIAL_DB = {
  projects: [],
  files: [],
  tasks: [],
  versions: [],
  feedbacks: [],
  artifacts: [],
  evidences: []
};

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function ensureDb() {
  ensureDir(DB_DIR);
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(INITIAL_DB, null, 2), "utf8");
  }
}

function loadDb() {
  ensureDb();
  const raw = fs.readFileSync(DB_FILE, "utf8");
  return JSON.parse(raw);
}

function saveDb(db) {
  ensureDb();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

module.exports = {
  DB_DIR,
  DB_FILE,
  ensureDir,
  ensureDb,
  loadDb,
  saveDb
};
