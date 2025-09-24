// RoomsSidebar.js
import React from "react";

const RoomsSidebar = ({ rooms, currentRoom, onJoin }) => {
  return (
    <div className="w-48 bg-gray-900 text-white flex flex-col p-2">
      <h2 className="text-lg font-bold mb-2">Rooms</h2>
      {rooms.map((room) => (
        <button
          key={room}
          onClick={() => onJoin(room)}
          className={`p-2 rounded mb-1 ${
            currentRoom === room ? "bg-blue-600" : "bg-gray-700 hover:bg-gray-600"
          }`}
        >
          {room}
        </button>
      ))}
    </div>
  );
};

export default RoomsSidebar;
