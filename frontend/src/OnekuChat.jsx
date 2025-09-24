import React, { useState, useEffect, useRef } from "react";
import { io } from "socket.io-client";
import RoomsSidebar from "./RoomsSidebar";
import UsersSidebar from "./UsersSidebar";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

export default function OnekuChat() {
  const socketRef = useRef(null);

  // Auth + UI state
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLogin, setIsLogin] = useState(true);
  const [user, setUser] = useState(null);
  const [formData, setFormData] = useState({ username: "", email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Chat state
  const [currentRoom, setCurrentRoom] = useState("General");
  const [messages, setMessages] = useState([]); // room messages
  const [privateChats, setPrivateChats] = useState({}); // { userId: [msg,...] }
  const [activePrivate, setActivePrivate] = useState(null); // selected user object for DM
  const [newMessage, setNewMessage] = useState("");
  const [typingUsers, setTypingUsers] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]); // array of user objects

  // refs
  const messagesEndRef = useRef(null);
  const typingTimeoutRef = useRef(null);

  const scrollToBottom = () => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });

  useEffect(() => {
    scrollToBottom();
  }, [messages, privateChats, activePrivate]);

  // Initialize socket once on mount
  useEffect(() => {
    socketRef.current = io(API_BASE_URL, { transports: ["websocket", "polling"] });

    // Generic handlers
    socketRef.current.on("receiveMessage", (msg) => {
      // room messages
      setMessages((prev) => [...prev, msg]);
    });

    socketRef.current.on("receivePrivateMessage", (msg) => {
      // msg: { from: { _id, username }, message, timestamp }
      setPrivateChats((prev) => ({
        ...prev,
        [msg.from._id]: [...(prev[msg.from._id] || []), msg],
      }));
    });

    socketRef.current.on("onlineUsers", (usersArray) => {
      // server should send array of user objects
      setOnlineUsers(usersArray || []);
    });

    socketRef.current.on("userTyping", (username) => {
      setTypingUsers((prev) => [...prev.filter((u) => u !== username), username]);
    });

    socketRef.current.on("userStoppedTyping", (username) => {
      setTypingUsers((prev) => prev.filter((u) => u !== username));
    });

    socketRef.current.on("authError", (err) => {
      console.error("authError from socket:", err);
      handleLogout(); // forced logout
    });

    // cleanup on unmount
    return () => {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
    
  }, []);

  // If we have saved token/user on load, authenticate socket + load messages
  useEffect(() => {
    const token = localStorage.getItem("onekuToken");
    const savedUser = localStorage.getItem("onekuUser");
    if (token && savedUser) {
      const parsedUser = JSON.parse(savedUser);
      setUser(parsedUser);
      setIsAuthenticated(true);

      // connect socket if not already
      if (socketRef.current && !socketRef.current.connected) socketRef.current.connect();

      // authenticate with server (server should verify token)
      socketRef.current.emit("authenticate", token);

      // join default room and load messages for that room
      joinRoom(currentRoom, token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- API helpers for messages persistence ---
  // load messages for a room (server should handle ?room=)
  const loadMessagesForRoom = async (roomName, token) => {
    try {
      const tokenToUse = token || localStorage.getItem("onekuToken");
      const url = `${API_BASE_URL}/api/messages?room=${encodeURIComponent(roomName)}`;
      const res = await fetch(url, {
        headers: tokenToUse ? { Authorization: `Bearer ${tokenToUse}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setMessages(Array.isArray(data) ? data : []);
      } else {
        // no room messages or unauthorized
        setMessages([]);
      }
    } catch (e) {
      console.error("loadMessagesForRoom error", e);
      setMessages([]);
    }
  };

  // load private chat history with a user
  const loadPrivateMessages = async (otherUserId, token) => {
    try {
      const tokenToUse = token || localStorage.getItem("onekuToken");
      const url = `${API_BASE_URL}/api/messages?privateWith=${otherUserId}`;
      const res = await fetch(url, {
        headers: tokenToUse ? { Authorization: `Bearer ${tokenToUse}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setPrivateChats((prev) => ({ ...prev, [otherUserId]: Array.isArray(data) ? data : [] }));
      }
    } catch (e) {
      console.error("loadPrivateMessages error", e);
    }
  };

  // --- Authentication (register/login) ---
  const handleAuth = async () => {
    setLoading(true);
    setError("");
    try {
      const endpoint = isLogin ? "/api/login" : "/api/register";
      const payload = isLogin
        ? { email: formData.email, password: formData.password }
        : formData;

      const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok) {
        // login returns token + user
        localStorage.setItem("onekuToken", data.token);
        localStorage.setItem("onekuUser", JSON.stringify(data.user));
        setUser(data.user);
        setIsAuthenticated(true);

        // ensure socket connected then authenticate
        if (socketRef.current && !socketRef.current.connected) socketRef.current.connect();
        socketRef.current.emit("authenticate", data.token);

        // join default room and load room messages
        joinRoom(currentRoom, data.token);
        setFormData({ username: "", email: "", password: "" });
      } else {
        setError(data.error || data.message || "Authentication failed");
      }
    } catch (e) {
      console.error(e);
      setError("Network error. Please try again.");
    }
    setLoading(false);
  };

  const handleLogout = () => {
    localStorage.removeItem("onekuToken");
    localStorage.removeItem("onekuUser");
    setUser(null);
    setIsAuthenticated(false);
    setMessages([]);
    setPrivateChats({});
    setActivePrivate(null);
    if (socketRef.current) {
      socketRef.current.emit("logout");
      socketRef.current.disconnect();
    }
  };

  // --- Rooms / Private chat logic ---
  const joinRoom = (roomName, token) => {
    setActivePrivate(null);
    setCurrentRoom(roomName);
    if (!socketRef.current) return;
    socketRef.current.emit("joinRoom", { room: roomName });
    // load persisted messages
    loadMessagesForRoom(roomName, token);
  };

  const startPrivateChat = async (otherUser) => {
    // otherUser is { _id, username, ... }
    setActivePrivate(otherUser);
    // load DB messages between current user and otherUser
    await loadPrivateMessages(otherUser._id);
    // focus UI on that private chat
  };

  // --- Sending messages ---
  const sendMessage = () => {
    const trimmed = newMessage.trim();
    if (!trimmed || !isAuthenticated || !socketRef.current) return;

    if (activePrivate) {
      // private DM
      socketRef.current.emit("privateMessage", {
        toUserId: activePrivate._id,
        message: trimmed,
      });

      // echo into local privateChats for immediate UI
      const msgObj = {
        from: { _id: user._id, username: user.username },
        to: { _id: activePrivate._id, username: activePrivate.username },
        message: trimmed,
        timestamp: Date.now(),
      };
      setPrivateChats((prev) => ({
        ...prev,
        [activePrivate._id]: [...(prev[activePrivate._id] || []), msgObj],
      }));
    } else {
      // room message
      socketRef.current.emit("sendMessage", { room: currentRoom, message: trimmed });

      // optional: optimistically append (server will broadcast also)
      const msgObj = {
        username: user.username,
        message: trimmed,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, msgObj]);
    }

    setNewMessage("");
    if (socketRef.current) socketRef.current.emit("stopTyping");
  };

  // Typing handlers
  const handleTyping = (value) => {
    setNewMessage(value);
    if (!socketRef.current) return;

    if (value.trim()) {
      socketRef.current.emit("typing");
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socketRef.current.emit("stopTyping");
      }, 1000);
    } else {
      socketRef.current.emit("stopTyping");
    }
  };

  const handleKeyPress = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const formatTime = (ts) =>
    ts ? new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";

  // Convenience: online count
  const onlineCount = onlineUsers.length;

  // UI when not authenticated
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-900 via-purple-900 to-indigo-900 flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-8 w-full max-w-md shadow-2xl border border-white/20">
          <div className="text-center mb-8">
            <h1 className="text-4xl font-bold text-white mb-2">Oneku</h1>
            <p className="text-blue-200">Connect and chat in real-time</p>
          </div>

          <div className="flex bg-white/20 rounded-lg p-1 mb-6">
            <button
              onClick={() => setIsLogin(true)}
              className={`flex-1 py-2 px-4 rounded-md transition-all ${
                isLogin ? "bg-white text-indigo-900 shadow-lg" : "text-white"
              }`}
            >
              Login
            </button>
            <button
              onClick={() => setIsLogin(false)}
              className={`flex-1 py-2 px-4 rounded-md transition-all ${
                !isLogin ? "bg-white text-indigo-900 shadow-lg" : "text-white"
              }`}
            >
              Register
            </button>
          </div>

          <div className="space-y-4">
            {!isLogin && (
              <input
                type="text"
                placeholder="Username"
                value={formData.username}
                onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
                required
              />
            )}

            <input
              type="email"
              placeholder="Email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
              required
            />

            <input
              type="password"
              placeholder="Password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              onKeyPress={(e) => e.key === "Enter" && handleAuth()}
              className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
              required
            />

            {error && <div className="bg-red-500/20 border border-red-500/50 text-red-200 px-4 py-3 rounded-lg">{error}</div>}

            <button
              onClick={handleAuth}
              disabled={loading}
              className="w-full bg-gradient-to-r from-blue-500 to-purple-600 text-white py-3 px-4 rounded-lg font-semibold hover:from-blue-600 hover:to-purple-700 transition-all transform hover:scale-105 disabled:opacity-50 disabled:transform-none"
            >
              {loading ? "Processing..." : isLogin ? "Login" : "Register"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Main chat UI (rooms + users sidebars + chat area)
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900 flex">
      <RoomsSidebar rooms={["General", "Sports", "Tech"]} currentRoom={currentRoom} onJoin={(r) => joinRoom(r)} />

      <UsersSidebar
        users={onlineUsers.filter((u) => u._id !== user._id)}
        onPrivateChat={(u) => startPrivateChat(u)}
      />

      <div className="flex-1 flex flex-col p-4">
        {/* Header */}
        <header className="bg-white/10 backdrop-blur-lg border-b border-white/20 p-4 rounded-t-2xl">
          <div className="max-w-6xl mx-auto flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <h1 className="text-2xl font-bold text-white">Oneku Chat</h1>
              <div className="flex items-center space-x-2 bg-green-500/20 px-3 py-1 rounded-full">
                <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                <span className="text-green-200 text-sm">{onlineCount} online</span>
              </div>
            </div>

            <div className="flex items-center space-x-4">
              <span className="text-white">Welcome, {user?.username}!</span>
              <button onClick={handleLogout} className="bg-red-500/20 hover:bg-red-500/30 text-red-200 px-4 py-2 rounded-lg transition-all">
                Logout
              </button>
            </div>
          </div>
        </header>

        {/* Chat area */}
        <main className="flex-1 max-w-6xl mx-auto w-full p-4 flex flex-col">
          <div className="bg-white/10 backdrop-blur-lg rounded-2xl shadow-2xl flex-1 flex flex-col border border-white/20">
            {/* Messages */}
            <div className="flex-1 p-6 overflow-y-auto space-y-4">
              {activePrivate ? (
                // Private chat messages
                (privateChats[activePrivate._id] || []).map((m, i) => (
                  <div key={i} className={`flex ${m.from._id === user._id ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-xs lg:max-w-md ${m.from._id === user._id ? "bg-blue-500 text-white" : "bg-white/20 text-white"} p-3 rounded-2xl`}>
                      {m.from._id !== user._id && <div className="text-xs text-blue-200 mb-1 font-semibold">{m.from.username}</div>}
                      <div className="break-words">{m.message}</div>
                      <div className="text-xs mt-1 text-gray-300">{formatTime(m.timestamp)}</div>
                    </div>
                  </div>
                ))
              ) : (
                // Room messages
                messages.map((msg, idx) => (
                  <div key={idx} className={`flex ${msg.type === "notification" ? "justify-center" : msg.username === user?.username ? "justify-end" : "justify-start"}`}>
                    {msg.type === "notification" ? (
                      <div className="bg-blue-500/20 text-blue-200 px-4 py-2 rounded-full text-sm">{msg.message}</div>
                    ) : (
                      <div className={`max-w-xs lg:max-w-md ${msg.username === user?.username ? "bg-blue-500 text-white" : "bg-white/20 text-white"} p-3 rounded-2xl`}>
                        {msg.username !== user?.username && <div className="text-xs text-blue-200 mb-1 font-semibold">{msg.username}</div>}
                        <div className="break-words">{msg.message}</div>
                        <div className={`text-xs mt-1 ${msg.username === user?.username ? "text-blue-100" : "text-gray-300"}`}>{formatTime(msg.timestamp)}</div>
                      </div>
                    )}
                  </div>
                ))
              )}

              {typingUsers.length > 0 && <div className="text-gray-400 text-sm italic">{typingUsers.join(", ")} {typingUsers.length === 1 ? "is" : "are"} typing...</div>}

              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="p-6 border-t border-white/20">
              <div className="flex space-x-4">
                <input
                  type="text"
                  value={newMessage}
                  onChange={(e) => handleTyping(e.target.value)}
                  onKeyPress={handleKeyPress}
                  placeholder={activePrivate ? `Message ${activePrivate.username}...` : `Message #${currentRoom}...`}
                  className="flex-1 px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
                />
                <button onClick={sendMessage} disabled={!newMessage.trim()} className="bg-gradient-to-r from-blue-500 to-purple-600 text-white px-6 py-3 rounded-lg font-semibold hover:from-blue-600 hover:to-purple-700 transition-all transform hover:scale-105 disabled:opacity-50 disabled:transform-none">
                  Send
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

// import React, { useState, useEffect, useRef } from 'react';
// import { io } from 'socket.io-client';
// import RoomsSidebar from "./RoomsSidebar";
// import UsersSidebar from "./UsersSidebar";

// // const API_BASE_URL = 'http://localhost:5000';
// // const socket = io(API_BASE_URL);
// const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
// const socket = io(API_BASE_URL);


// export default function OnekuChat() {
//   const [isAuthenticated, setIsAuthenticated] = useState(false);
//   const [isLogin, setIsLogin] = useState(true);
//   const [user, setUser] = useState(null);
//   const [messages, setMessages] = useState([]);
//   const [newMessage, setNewMessage] = useState('');
//   const [onlineUsers, setOnlineUsers] = useState(0);
//   const [typingUsers, setTypingUsers] = useState([]);
//   const [loading, setLoading] = useState(false);
//   const [error, setError] = useState('');
  
//   // Auth states
//   const [formData, setFormData] = useState({
//     username: '',
//     email: '',
//     password: ''
//   });

//   const messagesEndRef = useRef(null);
//   const typingTimeoutRef = useRef(null);

//   const scrollToBottom = () => {
//     messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
//   };

//   useEffect(() => {
//     scrollToBottom();
//   }, [messages]);

//   useEffect(() => {
//     // Check for saved token
//     const token = localStorage.getItem('onekuToken');
//     const savedUser = localStorage.getItem('onekuUser');
    
//     if (token && savedUser) {
//       setUser(JSON.parse(savedUser));
//       setIsAuthenticated(true);
//       socket.emit('authenticate', token);
//       loadMessages(token);
//     }

//     // Socket event listeners
//     socket.on('receiveMessage', (message) => {
//       setMessages(prev => [...prev, message]);
//     });

//     socket.on('userJoined', (notification) => {
//       setMessages(prev => [...prev, { ...notification, type: 'notification' }]);
//     });

//     socket.on('userLeft', (notification) => {
//       setMessages(prev => [...prev, { ...notification, type: 'notification' }]);
//     });

//     socket.on('onlineUsers', (count) => {
//       setOnlineUsers(count);
//     });

//     socket.on('userTyping', (username) => {
//       setTypingUsers(prev => [...prev.filter(u => u !== username), username]);
//     });

//     socket.on('userStoppedTyping', (username) => {
//       setTypingUsers(prev => prev.filter(u => u !== username));
//     });

//     socket.on('authError', (error) => {
//       console.error('Auth error:', error);
//       handleLogout();
//     });

//     return () => {
//       socket.off('receiveMessage');
//       socket.off('userJoined');
//       socket.off('userLeft');
//       socket.off('onlineUsers');
//       socket.off('userTyping');
//       socket.off('userStoppedTyping');
//       socket.off('authError');
//     };
//   }, []);

//   const loadMessages = async (token) => {
//     try {
//       const response = await fetch(`${API_BASE_URL}/api/messages`, {
//         headers: {
//           'Authorization': `Bearer ${token}`
//         }
//       });
//       if (response.ok) {
//         const data = await response.json();
//         setMessages(data);
//       }
//     } catch (error) {
//       console.error('Failed to load messages:', error);
//     }
//   };

//   const handleAuth = async () => {
//     setLoading(true);
//     setError('');

//     try {
//       const endpoint = isLogin ? '/api/login' : '/api/register';
//       const payload = isLogin 
//         ? { email: formData.email, password: formData.password }
//         : formData;

//       const response = await fetch(`${API_BASE_URL}${endpoint}`, {
//         method: 'POST',
//         headers: {
//           'Content-Type': 'application/json',
//         },
//         body: JSON.stringify(payload),
//       });

//       const data = await response.json();

//       if (response.ok) {
//         localStorage.setItem('onekuToken', data.token);
//         localStorage.setItem('onekuUser', JSON.stringify(data.user));
//         setUser(data.user);
//         setIsAuthenticated(true);
//         socket.emit('authenticate', data.token);
//         loadMessages(data.token);
//         setFormData({ username: '', email: '', password: '' });
//       } else {
//         setError(data.message || 'Something went wrong');
//       }
//     } catch (error) {
//       setError('Network error. Please try again.');
//     }

//     setLoading(false);
//   };

// // Join a room
// const joinRoom = (roomName) => {
//   socket.emit('joinRoom', { room: roomName });
//   setCurrentRoom(roomName);
//   loadMessagesForRoom(roomName);
// };
// socket.emit('sendMessage', { message: newMessage.trim(), room: currentRoom });

// const sendPrivateMessage = (toUserId, message) => {
//   socket.emit("privateMessage", { toUserId, message });
// };


// socket.on("receivePrivateMessage", (msg) => {
//   setPrivateChats(prev => ({
//     ...prev,
//     [msg.from._id]: [...(prev[msg.from._id] || []), msg]
//   }));
// });


//   const handleLogout = () => {
//     localStorage.removeItem('onekuToken');
//     localStorage.removeItem('onekuUser');
//     setUser(null);
//     setIsAuthenticated(false);
//     setMessages([]);
//     socket.disconnect();
//     socket.connect();
//   };

//   const sendMessage = () => {
//     if (newMessage.trim() && isAuthenticated) {
//       socket.emit('sendMessage', { message: newMessage.trim() });
//       setNewMessage('');
//       socket.emit('stopTyping');
//     }
//   };

//   const handleTyping = (value) => {
//     setNewMessage(value);
    
//     if (value.trim()) {
//       socket.emit('typing');
      
//       if (typingTimeoutRef.current) {
//         clearTimeout(typingTimeoutRef.current);
//       }
      
//       typingTimeoutRef.current = setTimeout(() => {
//         socket.emit('stopTyping');
//       }, 1000);
//     } else {
//       socket.emit('stopTyping');
//     }
//   };

//   const handleKeyPress = (e) => {
//     if (e.key === 'Enter' && !e.shiftKey) {
//       e.preventDefault();
//       sendMessage();
//     }
//   };

//   const formatTime = (timestamp) => {
//     return new Date(timestamp).toLocaleTimeString('en-US', {
//       hour: '2-digit',
//       minute: '2-digit'
//     });
//   };

//   if (!isAuthenticated) {
//     return (
//       <div className="min-h-screen bg-gradient-to-br from-blue-900 via-purple-900 to-indigo-900 flex items-center justify-center p-4">
//         <div className="bg-white/10 backdrop-blur-lg rounded-2xl p-8 w-full max-w-md shadow-2xl border border-white/20">
//           <div className="text-center mb-8">
//             <h1 className="text-4xl font-bold text-white mb-2">Oneku</h1>
//             <p className="text-blue-200">Connect and chat in real-time</p>
//           </div>

//           <div className="flex bg-white/20 rounded-lg p-1 mb-6">
//             <button
//               onClick={() => setIsLogin(true)}
//               className={`flex-1 py-2 px-4 rounded-md transition-all ${
//                 isLogin ? 'bg-white text-indigo-900 shadow-lg' : 'text-white'
//               }`}
//             >
//               Login
//             </button>
//             <button
//               onClick={() => setIsLogin(false)}
//               className={`flex-1 py-2 px-4 rounded-md transition-all ${
//                 !isLogin ? 'bg-white text-indigo-900 shadow-lg' : 'text-white'
//               }`}
//             >
//               Register
//             </button>
//           </div>

//           <div className="space-y-4">
//             {!isLogin && (
//               <input
//                 type="text"
//                 placeholder="Username"
//                 value={formData.username}
//                 onChange={(e) => setFormData({...formData, username: e.target.value})}
//                 className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
//                 required
//               />
//             )}
            
//             <input
//               type="email"
//               placeholder="Email"
//               value={formData.email}
//               onChange={(e) => setFormData({...formData, email: e.target.value})}
//               className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
//               required
//             />
            
//             <input
//               type="password"
//               placeholder="Password"
//               value={formData.password}
//               onChange={(e) => setFormData({...formData, password: e.target.value})}
//               onKeyPress={(e) => e.key === 'Enter' && handleAuth()}
//               className="w-full px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
//               required
//             />

//             {error && (
//               <div className="bg-red-500/20 border border-red-500/50 text-red-200 px-4 py-3 rounded-lg">
//                 {error}
//               </div>
//             )}

//             <button
//               onClick={handleAuth}
//               disabled={loading}
//               className="w-full bg-gradient-to-r from-blue-500 to-purple-600 text-white py-3 px-4 rounded-lg font-semibold hover:from-blue-600 hover:to-purple-700 transition-all transform hover:scale-105 disabled:opacity-50 disabled:transform-none"
//             >
//               {loading ? 'Processing...' : (isLogin ? 'Login' : 'Register')}
//             </button>
//           </div>
//         </div>
//       </div>
//     );
//   }

//   return (
//     <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900 flex flex-col">
//       {/* Header */}
//       <header className="bg-white/10 backdrop-blur-lg border-b border-white/20 p-4">
//         <div className="max-w-6xl mx-auto flex items-center justify-between">
//           <div className="flex items-center space-x-4">
//             <h1 className="text-2xl font-bold text-white">Oneku Chat</h1>
//             <div className="flex items-center space-x-2 bg-green-500/20 px-3 py-1 rounded-full">
//               <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
//               <span className="text-green-200 text-sm">{onlineUsers} online</span>
//             </div>
//           </div>
          
//           <div className="flex items-center space-x-4">
//             <span className="text-white">Welcome, {user?.username}!</span>
//             <button
//               onClick={handleLogout}
//               className="bg-red-500/20 hover:bg-red-500/30 text-red-200 px-4 py-2 rounded-lg transition-all"
//             >
//               Logout
//             </button>
//           </div>
//         </div>
//       </header>

//       {/* Chat Area */}
//       <div className="flex-1 max-w-6xl mx-auto w-full p-4 flex flex-col">
//         <div className="bg-white/10 backdrop-blur-lg rounded-2xl shadow-2xl flex-1 flex flex-col border border-white/20">
          
//           {/* Messages */}
//           <div className="flex-1 p-6 overflow-y-auto space-y-4">
//             {messages.map((msg, index) => (
//               <div key={index} className={`flex ${msg.type === 'notification' ? 'justify-center' : 'justify-start'}`}>
//                 {msg.type === 'notification' ? (
//                   <div className="bg-blue-500/20 text-blue-200 px-4 py-2 rounded-full text-sm">
//                     {msg.message}
//                   </div>
//                 ) : (
//                   <div className={`max-w-xs lg:max-w-md ${
//                     msg.username === user?.username 
//                       ? 'bg-blue-500 text-white ml-auto' 
//                       : 'bg-white/20 text-white'
//                   } p-3 rounded-2xl`}>
//                     {msg.username !== user?.username && (
//                       <div className="text-xs text-blue-200 mb-1 font-semibold">{msg.username}</div>
//                     )}
//                     <div className="break-words">{msg.message}</div>
//                     <div className={`text-xs mt-1 ${
//                       msg.username === user?.username ? 'text-blue-100' : 'text-gray-300'
//                     }`}>
//                       {formatTime(msg.timestamp)}
//                     </div>
//                   </div>
//                 )}
//               </div>
//             ))}
            
//             {typingUsers.length > 0 && (
//               <div className="text-gray-400 text-sm italic">
//                 {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
//               </div>
//             )}
            
//             <div ref={messagesEndRef} />
//           </div>

//           {/* Message Input */}
//           <div className="p-6 border-t border-white/20">
//             <div className="flex space-x-4">
//               <input
//                 type="text"
//                 value={newMessage}
//                 onChange={(e) => handleTyping(e.target.value)}
//                 onKeyPress={handleKeyPress}
//                 placeholder="Type your message..."
//                 className="flex-1 px-4 py-3 bg-white/20 border border-white/30 rounded-lg text-white placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-blue-400"
//               />
//               <button
//                 onClick={sendMessage}
//                 disabled={!newMessage.trim()}
//                 className="bg-gradient-to-r from-blue-500 to-purple-600 text-white px-6 py-3 rounded-lg font-semibold hover:from-blue-600 hover:to-purple-700 transition-all transform hover:scale-105 disabled:opacity-50 disabled:transform-none"
//               >
//                 Send
//               </button>
//             </div>
//           </div>
//         </div>
//       </div>
//     </div>
//   );
// }