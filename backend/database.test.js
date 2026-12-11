const mockConnect = jest.fn();
const mockQuit = jest.fn();
const mockOn = jest.fn();
const mockClient = {
  connect: mockConnect,
  quit: mockQuit,
  on: mockOn,
  isOpen: true,
  isReady: true
};

const mockCreateClient = jest.fn(() => mockClient);

jest.mock('redis', () => ({
  createClient: mockCreateClient
}));

const { connectRedis, getRedisClient, closeRedis } = require('./database');

describe('Redis Cloud Connection', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.REDIS_URL;
    mockClient.isOpen = true;
    mockClient.isReady = true;
    mockConnect.mockResolvedValue();
    mockQuit.mockResolvedValue();
  });

  afterEach(async () => {
    await closeRedis();
    process.env = ORIGINAL_ENV;
  });

  test('skips Redis connection when REDIS_URL is not set', async () => {
    await connectRedis();
    expect(mockCreateClient).not.toHaveBeenCalled();
    expect(getRedisClient()).toBeNull();
  });

  test('connects to Redis Cloud using REDIS_URL', async () => {
    process.env.REDIS_URL = 'redis://default:secret@redis-12345.c1.us-east-1-2.ec2.redns.redis-cloud.com:12345';

    await connectRedis();

    expect(mockCreateClient).toHaveBeenCalledWith({
      url: process.env.REDIS_URL,
      socket: {
        reconnectStrategy: expect.any(Function)
      }
    });
    expect(mockOn).toHaveBeenCalledWith('error', expect.any(Function));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(getRedisClient()).toBe(mockClient);
  });

  test('enables TLS when REDIS_URL uses rediss://', async () => {
    process.env.REDIS_URL = 'rediss://default:secret@redis-12345.c1.us-east-1-2.ec2.redns.redis-cloud.com:12345';

    await connectRedis();

    expect(mockCreateClient).toHaveBeenCalledWith({
      url: process.env.REDIS_URL,
      socket: {
        reconnectStrategy: expect.any(Function),
        tls: true
      }
    });
    expect(getRedisClient()).toBe(mockClient);
  });

  test('falls back gracefully and does not log full URL on connection failure', async () => {
    const secretUrl = 'rediss://default:supersecret@redis-12345.example.com:12345';
    process.env.REDIS_URL = secretUrl;
    mockConnect.mockRejectedValueOnce(new Error('Connection refused'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    await connectRedis();

    expect(getRedisClient()).toBeNull();
    const loggedMessages = errorSpy.mock.calls.flat().join(' ');
    expect(loggedMessages).not.toContain(secretUrl);
    errorSpy.mockRestore();
  });

  test('closes Redis connection gracefully on shutdown', async () => {
    process.env.REDIS_URL = 'redis://default:secret@redis-12345.example.com:12345';
    await connectRedis();
    expect(getRedisClient()).toBe(mockClient);

    await closeRedis();

    expect(mockQuit).toHaveBeenCalledTimes(1);
    expect(getRedisClient()).toBeNull();
  });
});
