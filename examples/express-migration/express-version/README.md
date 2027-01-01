# TaskAPI - Express Version

This is the Express baseline for the [bunWay 2.0.0 demo](../bunway-version/README.md). Keep authentication before protected handlers in both apps.

Reference implementation of TaskAPI using Express.js.

The Express baseline used Express 5.3.0 on Bun with three small handlers. The [2.0.0 benchmarks](../../../docs/guide/performance.md) measured a separate app with 500 dynamic routes, a JSON endpoint and a ten-middleware chain. This example was not timed.

## Features

- **Authentication**: Passport.js with local strategy
- **Sessions**: express-session with cookie-based sessions
- **Security**: Helmet for security headers, CORS, rate limiting
- **File Uploads**: Multer for multipart/form-data
- **Static Files**: express.static middleware
- **Error Handling**: Error middleware for sync and async errors
- **Validation**: Request body validation
- **CRUD Operations**: Full task management

## Installation

```bash
npm install
mkdir -p uploads   # for the uploaded files
```

## Run

```bash
npm start
```

Server runs on http://localhost:3000

## Test Users

- `admin` / `password123`
- `user` / `userpass`

## Endpoints

### Public

- `GET /` - API info
- `GET /api/health` - Health check
- `POST /api/auth/login` - Login

### Authenticated

- `POST /api/auth/logout` - Logout
- `GET /api/auth/me` - Current user
- `GET /api/tasks` - List tasks
- `POST /api/tasks` - Create task
- `GET /api/tasks/:id` - Get task
- `PUT /api/tasks/:id` - Update task
- `DELETE /api/tasks/:id` - Delete task
- `POST /api/upload/avatar` - Upload avatar

## Migration to bunway

See `../bunway-version/` for the same app on bunWay.
