// backend/index.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
require('dotenv').config();
const connectDB = require('./db');

const app = express();

const server = http.createServer(app);

const io = socketIo(server, {
  cors: {
    origin: [
      "http://localhost:3000",
      "http://localhost:5173",
      "https://onekuchat-frontend.vercel.app",
      "https://onekuchat.onrender.com"
    ],
    methods: ["GET", "POST"],
    credentials: true
  }
});


// Middleware
app.use(cors());
app.use(express.json());

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/oneku", {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email:    { type: String, required: true, unique: true },
  password: { type: String, required: true },
  createdAt:{ type: Date, default: Date.now }
});

// Public Message Schema
const messageSchema = new mongoose.Schema({
  username: { type: String, required: true },
  message:  { type: String, required: true },
  room:     { type: String, default: "global" },
  timestamp:{ type: Date, default: Date.now }
});

// Private Message Schema
const privateMessageSchema = new mongoose.Schema({
  senderId:   { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  receiverId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  message:    { type: String, required: true },
  timestamp:  { type: Date, default: Date.now },
  read:       { type: Boolean, default: false }
});

const User = mongoose.model("User", userSchema);
const Message = mongoose.model("Message", messageSchema);
const PrivateMessage = mongoose.model("PrivateMessage", privateMessageSchema);

// JWT Secret
const JWT_SECRET = process.env.JWT_SECRET || "oneku_secret_key";

// Verify JWT helper
function verifyJwt(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

// Auth Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ message: "Access token required" });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: "Invalid token" });
    req.user = user;
    next();
  });
};

// ================== ROUTES ==================

// Register
app.post("/api/register", async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Check existing user
    const existingUser = await User.findOne({ $or: [{ email }, { username }] });
    if (existingUser) return res.status(400).json({ message: "User already exists" });

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = new User({ username, email, password: hashedPassword });
    await user.save();

    const token = jwt.sign({ userId: user._id, username: user.username }, JWT_SECRET, { expiresIn: "7d" });

    res.status(201).json({ message: "User created", token, user: { username, email } });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// Login
app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: "Invalid credentials" });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: "Invalid credentials" });

    const token = jwt.sign({ userId: user._id, username: user.username }, JWT_SECRET, { expiresIn: "7d" });

    res.json({ message: "Login successful", token, user: { username: user.username, email: user.email } });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// Get last 50 public messages
app.get("/api/messages", authenticateToken, async (req, res) => {
  try {
    const messages = await Message.find().sort({ timestamp: -1 }).limit(50).select("username message room timestamp");
    res.json(messages.reverse());
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// Get private messages between two users
app.get("/api/private-messages/:userId", authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    const myId = req.user.userId;

    const messages = await PrivateMessage.find({
      $or: [
        { senderId: myId, receiverId: userId },
        { senderId: userId, receiverId: myId }
      ]
    }).sort({ timestamp: 1 });

    res.json(messages);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ================== SOCKET.IO ==================
const userSockets = {}; // maps userId -> socketId

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // Authenticate user
  socket.on("authenticate", (token) => {
    const user = verifyJwt(token);
    if (!user) {
      socket.emit("authError", "Invalid token");
      return;
    }
    socket.userId = user.userId;
    socket.username = user.username;
    userSockets[user.userId] = socket.id;

    console.log(`${user.username} authenticated`);

    io.emit("onlineUsers", Object.values(userSockets).map((socketId) => {
  const socket = io.sockets.sockets.get(socketId);
  return socket ? socket.username : null;
}).filter(Boolean));
;
  });

  // Public chat
  socket.on("sendMessage", async ({ message, room = "global" }) => {
    if (!socket.username) return;

    const msg = new Message({ username: socket.username, message, room });
    await msg.save();

    io.to(room).emit("receiveMessage", {
      username: socket.username,
      message,
      room,
      timestamp: msg.timestamp
    });
  });

  // Private chat
  socket.on("privateMessage", async ({ toUserId, message }) => {
    if (!socket.userId) return;

    const privateMsg = new PrivateMessage({
      senderId: socket.userId,
      receiverId: toUserId,
      message
    });
    await privateMsg.save();

    const toSocketId = userSockets[toUserId];
    if (toSocketId) {
      io.to(toSocketId).emit("receivePrivateMessage", {
        from: { userId: socket.userId, username: socket.username },
        message,
        timestamp: privateMsg.timestamp
      });
    }
  });

  // Typing indicators
  socket.on("typing", () => {
    socket.broadcast.emit("userTyping", socket.username);
  });

  socket.on("stopTyping", () => {
    socket.broadcast.emit("userStoppedTyping", socket.username);
  });

  // Disconnect
  socket.on("disconnect", () => {
    if (socket.userId) {
      delete userSockets[socket.userId];
      io.emit("onlineUsers", Object.keys(userSockets).length);
    }
    console.log("User disconnected:", socket.id);
  });
});

// ================== SERVER ==================
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Oneku server running on port ${PORT}`));

mongoose.connection.on("connected", () => console.log("Connected to MongoDB"));
mongoose.connection.on("error", (err) => console.log("MongoDB error:", err));
mongoose.connection.on("disconnected", () => console.log("Disconnected from MongoDB"));
mongoose.connection.on("reconnected", () => console.log("Reconnected to MongoDB"));
mongoose.connection.on("close", () => console.log("MongoDB connection closed"));
mongoose.connection.on("reconnectFailed", () => console.log("Reconnect to MongoDB failed"));