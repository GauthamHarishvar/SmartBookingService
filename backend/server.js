require('dotenv').config();
const app = require('./app');
const { connectDB, connectRedis, closeRedis, seedDefaultServices } = require('./database');

const PORT = process.env.PORT || 3000;
let server;

async function startServer() {
  try {
    await connectDB();
    await connectRedis();
    await seedDefaultServices();
    server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Smart Service Booking API running on port ${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
}

async function shutdown() {
  await closeRedis();
  if (server) {
    server.close(() => {
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startServer();
