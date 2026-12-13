# F1 Grand Prix Multiplayer

This is the 470 km/h player edition of the 3D racing game, upgraded with online rooms. A room code contains five changing words. Friends can open the invite URL from anywhere once this project is deployed to a public Node.js host.

## Run on your computer

1. Install Node.js 20 or newer.
2. Open this project folder in VS Code.
3. Open Terminal in VS Code and run:

   ```powershell
   npm install
   npm start
   ```

4. Open `http://localhost:3000`.
5. Click **CREATE RACE ROOM**, then copy the invite link and send it to friends.

`localhost` is only for testing on your own computer. For friends outside your network, deploy this whole folder to a public Node.js hosting service that supports long-running Node apps and WebSockets. Set the start command to `npm start`; the host supplies the `PORT` environment variable. Do not deploy only the `public` folder—the server is required.

## Multiplayer behavior

- Create a room to generate a five-word code and invitation URL.
- Friends open the URL or paste the code and press Join.
- The room host starts the synchronized countdown with **START RACE**.
- Up to 8 human players can join one room. The existing 9 AI opponents remain in each player's game locally; human friends appear as additional remote cars.
- Room codes are temporary and disappear when everyone leaves or the server restarts.

## Current game rules

- Player maximum speed: 470 km/h.
- AI maximum speed: 450 km/h.
- Race length: 6 laps.
- Automatic pit stop after lap 2.

Note: The server relays player positions; it does not yet implement authoritative physics or anti-cheat. Keep room links private with people you trust.
