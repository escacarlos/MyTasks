# MyTask

MyTask is a task/board planner inspired by the included UTask application. It provides account registration and login, personal boards, lists and cards, task completion/priorities, and a real-time team chat.

## Technologies

- **Backend:** C# / ASP.NET Core minimal APIs
- **Database:** MongoDB
- **Real-time chat:** ASP.NET Core SignalR
- **Authentication:** JWT bearer tokens and BCrypt password hashing
- **Frontend:** React and TypeScript, built with Vite

## Repository layout

- `backend/MyTask.Api` - C# minimal API, MongoDB repositories, JWT authentication and SignalR hub
- `frontend` - React and TypeScript client
- `task-app` - reference JavaScript/Vue application

## Prerequisites

- .NET 10 SDK
- MongoDB Community Server or MongoDB Atlas
- Node.js 20+ and npm

## Backend setup

1. Start MongoDB on `mongodb://localhost:27017`.
2. Update `backend/MyTask.Api/appsettings.json` if needed (MongoDB connection/database and JWT key).
3. Run:

```powershell
cd backend/MyTask.Api
dotnet restore
dotnet run
```

The API uses `http://localhost:5239` from the project's launch settings. Health check: `http://localhost:5239/health`.

For a deployment environment, override settings with environment variables, for example `MongoDB__ConnectionString`, `MongoDB__Database`, `Jwt__Key`, `Jwt__Issuer`, and `Jwt__Audience`. Replace the development JWT key with a long random secret and keep it outside source control.

## Frontend setup

In a separate terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

The frontend is configured for the backend URL `http://localhost:5239`. Update `frontend/src/api.ts` if the backend is hosted elsewhere.

### Sessions and chat testing

Authentication is stored in `localStorage` for the current browser origin. Normal tabs in the same browser profile share that storage, so they cannot reliably maintain independent logged-in users: use a separate browser or browser profile (or an isolated/private browsing context) for a second test session. A private/incognito window generally has separate storage for that browser's session.

Cards can be dragged between lists. The move is sent to the API and persisted. The handle (`⠿`) on a list header can also be dragged to reorder lists.

## Build

```powershell
cd frontend
npm run build

cd ../backend/MyTask.Api
dotnet build
```
