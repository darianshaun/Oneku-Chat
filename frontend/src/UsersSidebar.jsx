// UsersSidebar.js
import React from "react";

const UsersSidebar = ({ users, onPrivateChat }) => {
  return (
    <div className="w-48 bg-gray-800 text-white flex flex-col p-2">
      <h2 className="text-lg font-bold mb-2">Users</h2>
      {users.map((user) => (
        <button
          key={user._id}
          onClick={() => onPrivateChat(user)}
          className="p-2 rounded mb-1 bg-gray-700 hover:bg-gray-600"
        >
          {user.username}
        </button>
      ))}
    </div>
  );
};

export default UsersSidebar;
