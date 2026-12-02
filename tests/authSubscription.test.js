const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const sendEmailPath = require.resolve('../utils/sendEmail');
const tokenPath = require.resolve('../utils/generateToken');
const originalSendEmail = require.cache[sendEmailPath]?.exports;
const originalToken = require.cache[tokenPath]?.exports;

require.cache[sendEmailPath] = { exports: async () => ({}) };
require.cache[tokenPath] = {
  exports: (_id, sessionVersion) => `mock-token-${sessionVersion}`,
};

const User = require('../models/User');
const { registerUser, authUser } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

const originalFindOne = User.findOne;
const originalFindById = User.findById;
const originalFindByIdAndUpdate = User.findByIdAndUpdate;
const originalCreate = User.create;
const originalJwtSecret = process.env.JWT_SECRET;

test('registerUser starts a free one-month Pro trial for new accounts', async () => {
  let createdPayload = null;

  User.findOne = async (query) => {
    if (query && query.email) {
      return null;
    }
    return { email: 'admin@mcqvitals.com' };
  };

  User.create = async (data) => {
    createdPayload = data;
    return {
      _id: 'user-1',
      name: data.name,
      email: data.email,
      role: data.role,
      isApproved: data.isApproved,
      subscription: data.subscription,
      sessionVersion: 0,
    };
  };

  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };

  await registerUser(
    { body: { name: 'Test User', email: 'user@example.com', password: 'secret123' } },
    res
  );

  assert.equal(createdPayload.subscription.plan, 'monthly');
  assert.equal(createdPayload.subscription.status, 'active');
  assert.equal(createdPayload.subscription.isTrial, true);
  const trialDuration = new Date(createdPayload.subscription.expiryDate).getTime() - Date.now();
  assert.ok(trialDuration > 27 * 24 * 60 * 60 * 1000);
  assert.ok(trialDuration <= 32 * 24 * 60 * 60 * 1000);
  assert.equal(res.code, 201);
  assert.equal(res.payload.token, 'mock-token-0');
  assert.equal(res.payload.subscription.isTrial, true);
});

test('authUser invalidates the previous session when a new login succeeds', async () => {
  const user = {
    _id: 'user-1',
    name: 'Test User',
    email: 'user@example.com',
    role: 'student',
    isApproved: true,
    subscription: { plan: 'none', status: 'inactive' },
    sessionVersion: 0,
    matchPassword: async () => true,
  };
  User.findOne = async () => user;
  User.findByIdAndUpdate = async (_id, update) => {
    user.sessionVersion += update.$inc.sessionVersion;
    return user;
  };

  const firstResponse = {
    json(payload) {
      this.payload = payload;
    },
  };
  const secondResponse = {
    json(payload) {
      this.payload = payload;
    },
  };

  await authUser(
    { body: { email: user.email, password: 'secret123' } },
    firstResponse
  );
  await authUser(
    { body: { email: user.email, password: 'secret123' } },
    secondResponse
  );

  assert.equal(firstResponse.payload.token, 'mock-token-1');
  assert.equal(secondResponse.payload.token, 'mock-token-2');
});

test('protect rejects tokens from superseded sessions', async () => {
  process.env.JWT_SECRET = 'test-secret';
  const user = { _id: 'user-1', sessionVersion: 2 };
  User.findById = () => ({
    select: async () => user,
  });

  const response = {
    status(code) {
      this.code = code;
      return this;
    },
  };
  let nextCalled = false;
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    await protect(
      {
        headers: {
          authorization: `Bearer ${jwt.sign(
            { id: user._id, sessionVersion: 2 },
            process.env.JWT_SECRET
          )}`,
        },
      },
      response,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(nextCalled, true);
    nextCalled = false;

    await assert.rejects(
      protect(
        {
          headers: {
            authorization: `Bearer ${jwt.sign(
              { id: user._id, sessionVersion: 1 },
              process.env.JWT_SECRET
            )}`,
          },
        },
        response,
        () => {
          nextCalled = true;
        }
      ),
      /Not authorized, token failed/
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(nextCalled, false);
  assert.equal(response.code, 401);
});

process.on('exit', () => {
  User.findOne = originalFindOne;
  User.findById = originalFindById;
  User.findByIdAndUpdate = originalFindByIdAndUpdate;
  User.create = originalCreate;

  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }

  if (originalSendEmail) {
    require.cache[sendEmailPath] = { exports: originalSendEmail };
  }

  if (originalToken) {
    require.cache[tokenPath] = { exports: originalToken };
  }
});
