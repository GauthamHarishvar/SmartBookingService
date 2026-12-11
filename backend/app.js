const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { GoogleGenAI } = require('@google/genai');
const Service = require('./models/Service');
const Booking = require('./models/Booking');
const { getRedisClient } = require('./database');

const app = express();
const SERVICES_CACHE_KEY = 'services:all';
const VALID_STATUSES = ['Pending', 'Confirmed', 'Rejected', 'Completed'];

function getAllowedOrigins() {
  const raw = process.env.FRONTEND_URL || '';
  return raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function isLocalOrigin(origin) {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        return callback(null, true);
      }
      const normalizedOrigin = origin.replace(/\/+$/, '');
      const allowedOrigins = getAllowedOrigins();
      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      if (process.env.NODE_ENV !== 'production' && isLocalOrigin(normalizedOrigin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-admin-password']
  })
);
app.use(express.json());

async function getCachedServices() {
  const redis = getRedisClient();
  if (!redis) {
    return null;
  }
  try {
    const cached = await redis.get(SERVICES_CACHE_KEY);
    if (!cached) {
      return null;
    }
    return typeof cached === 'string' ? JSON.parse(cached) : cached;
  } catch (error) {
    console.error('Redis get error:', error.message);
    return null;
  }
}

async function setCachedServices(services) {
  const redis = getRedisClient();
  if (!redis) {
    return;
  }
  try {
    await redis.set(SERVICES_CACHE_KEY, JSON.stringify(services), { EX: 300 });
  } catch (error) {
    console.error('Redis set error:', error.message);
  }
}

async function invalidateServicesCache() {
  const redis = getRedisClient();
  if (!redis) {
    return;
  }
  try {
    await redis.del(SERVICES_CACHE_KEY);
  } catch (error) {
    console.error('Redis delete error:', error.message);
  }
}

function requireAdmin(req, res, next) {
  const adminPassword = process.env.ADMIN_PASSWORD;
  const providedPassword = req.headers['x-admin-password'];
  if (!adminPassword || !providedPassword || providedPassword !== adminPassword) {
    return res.status(401).json({ error: 'Unauthorized: Invalid admin password' });
  }
  next();
}

function generateBookingId() {
  const randomPart = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `SSB-${randomPart}`;
}

app.get('/api/health', async (req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  const redis = getRedisClient();
  let redisStatus = 'unavailable';

  if (redis) {
    try {
      await redis.ping();
      redisStatus = 'connected';
    } catch (error) {
      redisStatus = 'unavailable';
    }
  }

  const statusCode = mongoConnected ? 200 : 503;
  res.status(statusCode).json({
    status: mongoConnected ? 'ok' : 'degraded',
    dependencies: {
      mongodb: mongoConnected ? 'connected' : 'disconnected',
      redis: redisStatus
    }
  });
});

app.get('/api/services', async (req, res, next) => {
  try {
    const cached = await getCachedServices();
    if (cached) {
      return res.json(cached);
    }
    const services = await Service.find().sort({ createdAt: -1 });
    await setCachedServices(services);
    res.json(services);
  } catch (error) {
    next(error);
  }
});

app.post('/api/services', requireAdmin, async (req, res, next) => {
  try {
    const { name, category, description, price } = req.body;
    if (!name || !description || price === undefined || price === null || Number(price) < 0 || Number.isNaN(Number(price))) {
      return res.status(400).json({ error: 'Name, description, and a valid non-negative price are required' });
    }
    const service = await Service.create({
      name: String(name).trim(),
      category: category ? String(category).trim() : 'General Maintenance',
      description: String(description).trim(),
      price: Number(price)
    });
    await invalidateServicesCache();
    res.status(201).json(service);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/services/:id', requireAdmin, async (req, res, next) => {
  try {
    const deleted = await Service.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Service not found' });
    }
    await invalidateServicesCache();
    res.json({ message: 'Service deleted successfully' });
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid service ID' });
    }
    next(error);
  }
});

app.post('/api/ai/recommend', async (req, res) => {
  const { description } = req.body;
  if (!description || typeof description !== 'string' || !description.trim()) {
    return res.status(400).json({ error: 'Please provide a problem description' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'AI assistant is not configured. Please select a service manually.' });
  }

  try {
    const services = await Service.find();
    const serviceList = services.map((s) => `${s.name} (${s.category}) - $${s.price}: ${s.description}`).join('\n');

    const ai = new GoogleGenAI({ apiKey });
    const prompt = [
      'You are a helpful service booking assistant.',
      'Classify the customer request into one of these categories: Plumbing, Electrical, Cleaning, Appliance Repair, General Maintenance.',
      'Recommend the single most appropriate service from the available services list below.',
      'Return ONLY valid JSON with keys: "category", "suggestedService", and "explanation".',
      'Keep "explanation" to 1-2 short sentences.',
      '',
      'Available services:',
      serviceList || 'Pipe Leak & Plumbing Repair, Electrical Wiring & Fixture Fix, Deep Home Cleaning, Home Appliance Repair, General Handyman Maintenance',
      '',
      `Customer problem: ${description.trim()}`
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const rawText = (response.text || '').trim();
    const cleanedText = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleanedText);

    if (!parsed.category || !parsed.suggestedService || !parsed.explanation) {
      throw new Error('Incomplete AI response');
    }

    res.json({
      category: String(parsed.category),
      suggestedService: String(parsed.suggestedService),
      explanation: String(parsed.explanation)
    });
  } catch (error) {
    console.error('Gemini AI error:', error);
    const statusCode = error.status || 503;
    res.status(statusCode).json({
      error: `AI assistant error: ${error.message || 'Unable to process request'}`
    });
  }
});

app.post('/api/bookings', async (req, res, next) => {
  try {
    const {
      serviceId,
      customerName,
      customerEmail,
      customerPhone,
      appointmentDate,
      appointmentTime,
      problemDescription
    } = req.body;

    if (
      !serviceId ||
      !customerName ||
      !customerEmail ||
      !customerPhone ||
      !appointmentDate ||
      !appointmentTime ||
      !problemDescription
    ) {
      return res.status(400).json({ error: 'All booking fields are required' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(String(customerEmail).trim())) {
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }

    let service;
    try {
      service = await Service.findById(serviceId);
    } catch (err) {
      return res.status(400).json({ error: 'Invalid service selected' });
    }

    if (!service) {
      return res.status(404).json({ error: 'Selected service was not found' });
    }

    const booking = await Booking.create({
      bookingId: generateBookingId(),
      serviceId: service._id,
      serviceName: service.name,
      customerName: String(customerName).trim(),
      customerEmail: String(customerEmail).trim(),
      customerPhone: String(customerPhone).trim(),
      appointmentDate: String(appointmentDate).trim(),
      appointmentTime: String(appointmentTime).trim(),
      problemDescription: String(problemDescription).trim(),
      status: 'Pending'
    });

    res.status(201).json(booking);
  } catch (error) {
    next(error);
  }
});

app.get('/api/bookings/track/:bookingId', async (req, res, next) => {
  try {
    const bookingId = String(req.params.bookingId).trim().toUpperCase();
    const booking = await Booking.findOne({ bookingId });
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    res.json(booking);
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword || !password || password !== adminPassword) {
    return res.status(401).json({ error: 'Invalid admin password' });
  }
  res.json({ authenticated: true });
});

app.get('/api/admin/bookings', requireAdmin, async (req, res, next) => {
  try {
    const bookings = await Booking.find().sort({ createdAt: -1 });
    const stats = {
      total: bookings.length,
      pending: bookings.filter((b) => b.status === 'Pending').length,
      confirmed: bookings.filter((b) => b.status === 'Confirmed').length,
      rejected: bookings.filter((b) => b.status === 'Rejected').length,
      completed: bookings.filter((b) => b.status === 'Completed').length
    };
    res.json({ bookings, stats });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/bookings/:id/status', requireAdmin, async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid booking status' });
    }
    const booking = await Booking.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    );
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    res.json(booking);
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid booking ID' });
    }
    next(error);
  }
});

app.use((err, req, res, next) => {
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed by CORS' });
  }
  console.error('Server error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
