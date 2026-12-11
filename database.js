const dns = require('dns');
const mongoose = require('mongoose');
const { createClient } = require('redis');
const Service = require('./models/Service');

let redisClient = null;

async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not set');
  }
  dns.setServers(['8.8.8.8', '8.8.4.4']);
  try {
    await mongoose.connect(uri);
    console.log('Connected to MongoDB successfully');
  } catch (error) {
    console.error('Failed to connect to MongoDB:', error.message);
    throw error;
  }
}

async function connectRedis() {
  const url = process.env.REDIS_URL ? process.env.REDIS_URL.trim() : '';
  if (!url) {
    console.log('REDIS_URL is not set, continuing with MongoDB');
    redisClient = null;
    return;
  }

  const clientOptions = {
    url,
    socket: {
      reconnectStrategy: (retries) => (retries > 2 ? false : 500)
    }
  };

  if (url.startsWith('rediss://')) {
    clientOptions.socket.tls = true;
  }

  const client = createClient(clientOptions);

  client.on('error', (error) => {
    console.error('Redis error:', error.message);
  });

  try {
    await client.connect();
    redisClient = client;
    console.log('Connected to Redis');
  } catch (error) {
    console.error('Redis unavailable, continuing with MongoDB:', error.message);
    redisClient = null;
  }
}

function getRedisClient() {
  if (redisClient && redisClient.isOpen && redisClient.isReady) {
    return redisClient;
  }
  return null;
}

async function closeRedis() {
  if (redisClient && redisClient.isOpen) {
    try {
      await redisClient.quit();
      console.log('Redis connection closed');
    } catch (error) {
      console.error('Error closing Redis connection:', error.message);
    } finally {
      redisClient = null;
    }
  } else {
    redisClient = null;
  }
}

async function seedDefaultServices() {
  try {
    const count = await Service.countDocuments();
    if (count > 0) {
      return;
    }
    const defaultServices = [
      {
        name: 'Pipe Leak & Plumbing Repair',
        category: 'Plumbing',
        description: 'Fix leaking pipes, clogged drains, faucets, and bathroom fittings.',
        price: 60
      },
      {
        name: 'Electrical Wiring & Fixture Fix',
        category: 'Electrical',
        description: 'Troubleshoot power outlets, circuit breakers, switches, and lighting.',
        price: 75
      },
      {
        name: 'Deep Home Cleaning',
        category: 'Cleaning',
        description: 'Thorough cleaning for kitchens, bathrooms, floors, and living spaces.',
        price: 90
      },
      {
        name: 'Home Appliance Repair',
        category: 'Appliance Repair',
        description: 'Diagnostics and repair for refrigerators, washing machines, and ovens.',
        price: 85
      },
      {
        name: 'General Handyman Maintenance',
        category: 'General Maintenance',
        description: 'Door repairs, furniture assembly, wall mounting, and minor fixes.',
        price: 55
      }
    ];
    await Service.insertMany(defaultServices);
    console.log('Seeded default services');
  } catch (error) {
    console.error('Error seeding default services:', error.message);
  }
}

module.exports = {
  connectDB,
  connectRedis,
  getRedisClient,
  closeRedis,
  seedDefaultServices
};
