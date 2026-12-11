const request = require('supertest');
const mongoose = require('mongoose');

jest.mock('./models/Service');
jest.mock('./models/Booking');
jest.mock('./database', () => ({
  connectDB: jest.fn(),
  connectRedis: jest.fn(),
  closeRedis: jest.fn(),
  seedDefaultServices: jest.fn(),
  getRedisClient: jest.fn()
}));

const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: {
      generateContent: mockGenerateContent
    }
  }))
}));

const Service = require('./models/Service');
const Booking = require('./models/Booking');
const { getRedisClient } = require('./database');
const app = require('./app');

describe('Smart Service Booking API', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...ORIGINAL_ENV,
      ADMIN_PASSWORD: 'test-admin-password',
      GEMINI_API_KEY: 'test-gemini-key'
    };
    getRedisClient.mockReturnValue(null);
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  test('GET /api/health returns ok status when MongoDB is connected', async () => {
    const originalReadyState = mongoose.connection.readyState;
    Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
    getRedisClient.mockReturnValue({ ping: jest.fn().mockResolvedValue('PONG') });

    const res = await request(app).get('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      dependencies: {
        mongodb: 'connected',
        redis: 'connected'
      }
    });

    Object.defineProperty(mongoose.connection, 'readyState', { value: originalReadyState, configurable: true });
  });

  test('GET /api/health returns 503 when MongoDB is disconnected', async () => {
    const originalReadyState = mongoose.connection.readyState;
    Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });
    getRedisClient.mockReturnValue(null);

    const res = await request(app).get('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({
      status: 'degraded',
      dependencies: {
        mongodb: 'disconnected',
        redis: 'unavailable'
      }
    });

    Object.defineProperty(mongoose.connection, 'readyState', { value: originalReadyState, configurable: true });
  });

  test('CORS allows configured FRONTEND_URL and blocks unknown origins in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://smart-booking.vercel.app';
    Service.find.mockReturnValue({
      sort: jest.fn().mockResolvedValue([])
    });

    const allowedRes = await request(app)
      .get('/api/services')
      .set('Origin', 'https://smart-booking.vercel.app');
    expect(allowedRes.statusCode).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe('https://smart-booking.vercel.app');

    const blockedRes = await request(app)
      .get('/api/services')
      .set('Origin', 'https://malicious.example.com');
    expect(blockedRes.statusCode).toBe(403);
  });

  test('GET /api/services returns services from MongoDB when Redis is unavailable', async () => {
    const mockServices = [
      { _id: '1', name: 'Plumbing Repair', category: 'Plumbing', description: 'Fix pipes', price: 60 }
    ];
    Service.find.mockReturnValue({
      sort: jest.fn().mockResolvedValue(mockServices)
    });

    const res = await request(app).get('/api/services');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(mockServices);
  });

  test('GET /api/services caches services in Redis for 5 minutes on cache miss', async () => {
    const mockServices = [
      { _id: '1', name: 'Plumbing Repair', category: 'Plumbing', description: 'Fix pipes', price: 60 }
    ];
    const mockSet = jest.fn().mockResolvedValue('OK');
    getRedisClient.mockReturnValue({
      get: jest.fn().mockResolvedValue(null),
      set: mockSet
    });
    Service.find.mockReturnValue({
      sort: jest.fn().mockResolvedValue(mockServices)
    });

    const res = await request(app).get('/api/services');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(mockServices);
    expect(mockSet).toHaveBeenCalledWith('services:all', JSON.stringify(mockServices), { EX: 300 });
  });

  test('GET /api/services returns cached services when Redis has data', async () => {
    const cachedServices = [
      { _id: '2', name: 'Deep Cleaning', category: 'Cleaning', description: 'Clean home', price: 90 }
    ];
    getRedisClient.mockReturnValue({
      get: jest.fn().mockResolvedValue(JSON.stringify(cachedServices))
    });

    const res = await request(app).get('/api/services');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(cachedServices);
    expect(Service.find).not.toHaveBeenCalled();
  });

  test('POST /api/services requires admin authentication', async () => {
    const res = await request(app).post('/api/services').send({
      name: 'AC Repair',
      category: 'Appliance Repair',
      description: 'Fix AC units',
      price: 100
    });
    expect(res.statusCode).toBe(401);
  });

  test('POST /api/services creates a service and invalidates Redis cache', async () => {
    const mockDel = jest.fn().mockResolvedValue(1);
    getRedisClient.mockReturnValue({ del: mockDel });

    const createdService = {
      _id: 'svc123',
      name: 'AC Repair',
      category: 'Appliance Repair',
      description: 'Fix AC units',
      price: 100
    };
    Service.create.mockResolvedValue(createdService);

    const res = await request(app)
      .post('/api/services')
      .set('x-admin-password', 'test-admin-password')
      .send({
        name: 'AC Repair',
        category: 'Appliance Repair',
        description: 'Fix AC units',
        price: 100
      });

    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual(createdService);
    expect(mockDel).toHaveBeenCalledWith('services:all');
  });

  test('DELETE /api/services/:id deletes a service when authorized', async () => {
    const mockDel = jest.fn().mockResolvedValue(1);
    getRedisClient.mockReturnValue({ del: mockDel });
    Service.findByIdAndDelete.mockResolvedValue({ _id: 'svc123' });

    const res = await request(app)
      .delete('/api/services/svc123')
      .set('x-admin-password', 'test-admin-password');

    expect(res.statusCode).toBe(200);
    expect(res.body.message).toBe('Service deleted successfully');
    expect(mockDel).toHaveBeenCalledWith('services:all');
  });

  test('POST /api/bookings validates required fields', async () => {
    const res = await request(app).post('/api/bookings').send({
      customerName: 'Alice'
    });
    expect(res.statusCode).toBe(400);
  });

  test('POST /api/bookings creates a booking for a valid service', async () => {
    Service.findById.mockResolvedValue({ _id: 'svc1', name: 'Plumbing Repair' });
    Booking.create.mockImplementation(async (data) => ({ _id: 'bk1', ...data }));

    const res = await request(app).post('/api/bookings').send({
      serviceId: 'svc1',
      customerName: 'Alice Smith',
      customerEmail: 'alice@example.com',
      customerPhone: '555-0100',
      appointmentDate: '2026-12-20',
      appointmentTime: '10:00',
      problemDescription: 'Sink is leaking'
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.bookingId).toMatch(/^SSB-/);
    expect(res.body.status).toBe('Pending');
    expect(res.body.serviceName).toBe('Plumbing Repair');
  });

  test('GET /api/bookings/track/:bookingId returns booking or 404', async () => {
    Booking.findOne.mockResolvedValueOnce({
      bookingId: 'SSB-123456',
      status: 'Confirmed'
    });

    const foundRes = await request(app).get('/api/bookings/track/ssb-123456');
    expect(foundRes.statusCode).toBe(200);
    expect(foundRes.body.status).toBe('Confirmed');

    Booking.findOne.mockResolvedValueOnce(null);
    const missingRes = await request(app).get('/api/bookings/track/SSB-000000');
    expect(missingRes.statusCode).toBe(404);
  });

  test('GET /api/admin/bookings returns bookings and stats when authorized', async () => {
    Booking.find.mockReturnValue({
      sort: jest.fn().mockResolvedValue([
        { _id: '1', status: 'Pending' },
        { _id: '2', status: 'Confirmed' },
        { _id: '3', status: 'Completed' }
      ])
    });

    const res = await request(app)
      .get('/api/admin/bookings')
      .set('x-admin-password', 'test-admin-password');

    expect(res.statusCode).toBe(200);
    expect(res.body.stats).toEqual({
      total: 3,
      pending: 1,
      confirmed: 1,
      rejected: 0,
      completed: 1
    });
  });

  test('PATCH /api/admin/bookings/:id/status updates booking status', async () => {
    Booking.findByIdAndUpdate.mockResolvedValue({ _id: 'bk1', status: 'Confirmed' });

    const res = await request(app)
      .patch('/api/admin/bookings/bk1/status')
      .set('x-admin-password', 'test-admin-password')
      .send({ status: 'Confirmed' });

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('Confirmed');
  });

  test('POST /api/ai/recommend returns structured recommendation from Gemini', async () => {
    Service.find.mockResolvedValue([
      { name: 'Pipe Leak & Plumbing Repair', category: 'Plumbing', price: 60, description: 'Fix leaks' }
    ]);
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        category: 'Plumbing',
        suggestedService: 'Pipe Leak & Plumbing Repair',
        explanation: 'A leaking sink requires a plumbing specialist.'
      })
    });

    const res = await request(app)
      .post('/api/ai/recommend')
      .send({ description: 'My kitchen sink is leaking water' });

    expect(res.statusCode).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.5-flash-lite'
      })
    );
    expect(res.body).toEqual({
      category: 'Plumbing',
      suggestedService: 'Pipe Leak & Plumbing Repair',
      explanation: 'A leaking sink requires a plumbing specialist.'
    });
  });

  test('POST /api/ai/recommend handles Gemini API failures gracefully', async () => {
    Service.find.mockResolvedValue([]);
    mockGenerateContent.mockRejectedValue(new Error('API quota exceeded'));

    const res = await request(app)
      .post('/api/ai/recommend')
      .send({ description: 'My outlet sparked' });

    expect(res.statusCode).toBe(503);
    expect(res.body.error).toContain('API quota exceeded');
  });
});
