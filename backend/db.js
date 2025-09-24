// import mongoose from "mongoose";

// const connectDB = async () => {
//   try {
//     // Choose local DB in development, Atlas in production
//     const uri =
//       process.env.NODE_ENV === "production"
//         ? process.env.MONGODB_URI_ATLAS
//         : process.env.MONGODB_URI_LOCAL;

//     await mongoose.connect(uri);

//     console.log(`✅ MongoDB connected: ${uri.includes("localhost") ? "Local" : "Atlas"}`);
//   } catch (error) {
//     console.error("❌ MongoDB error:", error.message);
//     process.exit(1); // Exit process if DB connection fails
//   }
// };

// export default connectDB;
