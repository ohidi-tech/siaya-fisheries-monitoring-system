import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import axios from 'axios';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID, scrypt as callbackScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import Papa from 'papaparse';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.DATA_DIRECTORY
  ? path.resolve(process.env.DATA_DIRECTORY)
  : path.join(projectDirectory, 'data');
const collectionDataPath = path.join(dataDirectory, 'collection-records.json');
const collectionSitesDataPath = path.join(dataDirectory, 'collection-sites.json');
const usersDataPath = path.join(dataDirectory, 'users.json');
const scrypt = promisify(callbackScrypt);

// Middleware
app.use(cors({ origin: false }));
app.use(express.json({
  limit: '1mb',
  type: (req) => req.path !== '/api/collection-records/import',
}));
app.use('/api/collection-records/import', express.json({ limit: '18mb' }));
app.use(express.urlencoded({ extended: true }));

// MongoDB Connection
export async function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri && process.env.NODE_ENV === 'production') {
    console.log('MongoDB is not configured; using persistent file storage');
    return;
  }
  const connectionUri = uri || 'mongodb://localhost:27017/fisheries';
  await mongoose.connect(connectionUri);
  console.log('✓ MongoDB connected');
}

// ==================== SCHEMAS ====================

// BMU Schema
const bmuSchema = new mongoose.Schema({
  odkId: String,
  name: String,
  lat: Number,
  lng: Number,
  members: Number,
  women: Number,
  youth: Number,
  production: Number,
  lastInspection: Date,
  riskRating: String,
  syncedAt: { type: Date, default: Date.now },
  rawData: Object,
});

// Inspection Schema
const inspectionSchema = new mongoose.Schema({
  odkId: String,
  site: String,
  date: Date,
  inspector: String,
  status: String,
  findings: String,
  syncedAt: { type: Date, default: Date.now },
  rawData: Object,
});

// Cooperative Schema
const cooperativeSchema = new mongoose.Schema({
  odkId: String,
  name: String,
  members: Number,
  women: Number,
  youth: Number,
  production: Number,
  status: String,
  syncedAt: { type: Date, default: Date.now },
  rawData: Object,
});

// Data Sync Log Schema
const syncLogSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  status: String,
  recordsImported: Number,
  errors: [String],
  details: String,
  provider: String,
}, { suppressReservedKeysWarning: true });

const BMU = mongoose.model('BMU', bmuSchema);
const Inspection = mongoose.model('Inspection', inspectionSchema);
const Cooperative = mongoose.model('Cooperative', cooperativeSchema);
const SyncLog = mongoose.model('SyncLog', syncLogSchema);

const memoryStore = {
  bmus: new Map(),
  inspections: new Map(),
  cooperatives: new Map(),
  syncLogs: [],
};
let collectionRecords = [];
let collectionRecordsLoaded;
let collectionWriteQueue = Promise.resolve();
let collectionSites = [];
let collectionSitesLoaded;
let collectionSitesWriteQueue = Promise.resolve();
let users = [];
let usersLoaded;
let usersWriteQueue = Promise.resolve();
const sessions = new Map();
const loginAttempts = new Map();

const loadCollectionRecords = () => {
  if (!collectionRecordsLoaded) {
    collectionRecordsLoaded = readFile(collectionDataPath, 'utf8')
      .then((contents) => {
        const parsed = JSON.parse(contents);
        if (!Array.isArray(parsed)) throw new Error('Collection data file must contain a JSON array');
        collectionRecords = parsed;
      })
      .catch((error) => {
        if (error.code === 'ENOENT') return;
        throw error;
      });
  }
  return collectionRecordsLoaded;
};

const saveCollectionRecords = () => {
  collectionWriteQueue = collectionWriteQueue.catch(() => {}).then(async () => {
    await mkdir(dataDirectory, { recursive: true });
    await writeFile(collectionDataPath, JSON.stringify(collectionRecords, null, 2), 'utf8');
  });
  return collectionWriteQueue;
};

const loadCollectionSites = () => {
  if (!collectionSitesLoaded) {
    collectionSitesLoaded = readFile(collectionSitesDataPath, 'utf8')
      .then((contents) => {
        const parsed = JSON.parse(contents);
        if (!Array.isArray(parsed)) throw new Error('Collection sites file must contain a JSON array');
        collectionSites = parsed;
      })
      .catch((error) => {
        if (error.code === 'ENOENT') return;
        throw error;
      });
  }
  return collectionSitesLoaded;
};

const saveCollectionSites = () => {
  collectionSitesWriteQueue = collectionSitesWriteQueue.catch(() => {}).then(async () => {
    await mkdir(dataDirectory, { recursive: true });
    await writeFile(collectionSitesDataPath, JSON.stringify(collectionSites, null, 2), 'utf8');
  });
  return collectionSitesWriteQueue;
};

const hashPassword = async (password) => {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt}$${hash.toString('hex')}`;
};

const verifyPassword = async (password, storedHash) => {
  const [algorithm, n, r, p, salt, expected] = storedHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !expected) return false;
  const expectedBuffer = Buffer.from(expected, 'hex');
  const actual = await scrypt(password, salt, expectedBuffer.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
};

const validUsername = (username) => typeof username === 'string'
  && /^[a-zA-Z0-9._-]{3,40}$/.test(username);
const validPassword = (password) => typeof password === 'string'
  && password.length >= 12
  && password.length <= 256;
const publicUser = ({ id, username, role, active, createdAt }) => ({ id, username, role, active, createdAt });

const saveUsers = () => {
  usersWriteQueue = usersWriteQueue.catch(() => {}).then(async () => {
    await mkdir(dataDirectory, { recursive: true });
    await writeFile(usersDataPath, JSON.stringify(users, null, 2), 'utf8');
  });
  return usersWriteQueue;
};

const loadUsers = () => {
  if (!usersLoaded) {
    usersLoaded = (async () => {
      try {
        const contents = await readFile(usersDataPath, 'utf8');
        users = JSON.parse(contents);
        if (!Array.isArray(users)) throw new Error('User store must contain a JSON array');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        users = [];
      }

      const adminUsername = process.env.ADMIN_USERNAME?.trim();
      const adminPassword = process.env.ADMIN_PASSWORD;
      if (adminUsername || adminPassword) {
        if (!validUsername(adminUsername) || !validPassword(adminPassword)) {
          throw new Error('ADMIN_USERNAME must be 3-40 letters, numbers, dots, underscores or hyphens; ADMIN_PASSWORD must be 12-256 characters.');
        }
        if (!users.some((user) => user.username.toLowerCase() === adminUsername.toLowerCase())) {
          users.push({
            id: randomUUID(),
            username: adminUsername,
            passwordHash: await hashPassword(adminPassword),
            role: 'admin',
            active: true,
            createdAt: new Date().toISOString(),
          });
          await saveUsers();
        }
      }
    })();
  }
  return usersLoaded;
};

const sessionCookie = (token, maxAge) => {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `fishmonitor_session=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${maxAge}${secure}`;
};

const authenticateRequest = async (req, res, next) => {
  try {
    await loadUsers();
    const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
      .find((part) => part.startsWith('fishmonitor_session='));
    const token = cookie?.slice('fishmonitor_session='.length);
    const tokenHash = token && createHash('sha256').update(token).digest('hex');
    const session = tokenHash && sessions.get(tokenHash);
    if (!session || session.expiresAt <= Date.now()) {
      if (tokenHash) sessions.delete(tokenHash);
      return res.status(401).json({ success: false, error: 'Please sign in to continue' });
    }

    const user = users.find((item) => item.id === session.userId && item.active);
    if (!user) {
      sessions.delete(tokenHash);
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return res.status(401).json({ success: false, error: 'This account is disabled. Contact an administrator.' });
    }
    req.authUser = user;
    next();
  } catch (error) {
    console.error('Authentication error:', error.message);
    res.status(500).json({ success: false, error: 'Authentication service is unavailable' });
  }
};

const requireRoles = (...roles) => (req, res, next) => {
  if (!roles.includes(req.authUser?.role)) {
    return res.status(403).json({ success: false, error: 'Your account does not have permission for this action' });
  }
  next();
};

// ==================== ODK INTEGRATION ====================

const odkConfig = {
  baseURL: process.env.ODK_BASE_URL || 'https://kc.kobotoolbox.org/api/v1',
  username: process.env.ODK_USERNAME || '',
  password: process.env.ODK_PASSWORD || '',
};

// Create authenticated axios instance for ODK
const odkClient = axios.create({
  baseURL: odkConfig.baseURL,
  auth: {
    username: odkConfig.username,
    password: odkConfig.password,
  },
  timeout: 30000,
});

const dataPlatforms = {
  'team-collection': {
    label: 'Built-in Team Collection',
    baseURL: '',
    username: '',
    password: '',
  },
  'odk-central': {
    label: 'ODK Central',
    baseURL: process.env.ODK_CENTRAL_BASE_URL || '',
    username: process.env.ODK_CENTRAL_USERNAME || '',
    password: process.env.ODK_CENTRAL_PASSWORD || '',
  },
  kobo: {
    label: 'KoboToolbox',
    baseURL: process.env.KOBO_BASE_URL || 'https://kf.kobotoolbox.org/api/v2',
    apiToken: process.env.KOBO_API_TOKEN || '',
  },
  surveycto: {
    label: 'SurveyCTO',
    baseURL: process.env.SURVEYCTO_BASE_URL || '',
    username: process.env.SURVEYCTO_USERNAME || '',
    password: process.env.SURVEYCTO_PASSWORD || '',
  },
  ona: {
    label: 'ONA',
    baseURL: process.env.ONA_BASE_URL || 'https://api.ona.io/api/v1',
    username: process.env.ONA_USERNAME || '',
    password: process.env.ONA_PASSWORD || '',
  },
  'google-sheets': {
    label: 'Google Sheets',
  },
};

const validPreferredCollectionTools = new Set(Object.keys(dataPlatforms));
const appSettingsPath = path.join(dataDirectory, 'app-settings.json');
let appSettings = { preferredCollectionTool: 'team-collection' };
let appSettingsLoaded;
let appSettingsWriteQueue = Promise.resolve();

const loadAppSettings = () => {
  if (!appSettingsLoaded) {
    appSettingsLoaded = readFile(appSettingsPath, 'utf8')
      .then((contents) => {
        const parsed = JSON.parse(contents);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Application settings file must contain a JSON object');
        }
        const preferredCollectionTool = parsed.preferredCollectionTool === undefined
          ? 'team-collection'
          : parsed.preferredCollectionTool;
        if (typeof preferredCollectionTool !== 'string' || !validPreferredCollectionTools.has(preferredCollectionTool)) {
          throw new Error('Application settings contain an invalid preferred collection tool');
        }
        appSettings = { preferredCollectionTool };
      })
      .catch((error) => {
        if (error.code === 'ENOENT') return;
        throw error;
      });
  }
  return appSettingsLoaded;
};

const saveAppSettings = () => {
  appSettingsWriteQueue = appSettingsWriteQueue.catch(() => {}).then(async () => {
    await mkdir(dataDirectory, { recursive: true });
    await writeFile(appSettingsPath, JSON.stringify(appSettings, null, 2), 'utf8');
  });
  return appSettingsWriteQueue;
};

const getDataUrl = (provider) => {
  if (provider === 'odk-central') {
    return process.env.ODK_CENTRAL_DATA_URL
      || (process.env.ODK_CENTRAL_PROJECT_ID && process.env.ODK_CENTRAL_FORM_ID
        ? `${dataPlatforms[provider].baseURL}/v1/projects/${process.env.ODK_CENTRAL_PROJECT_ID}/forms/${process.env.ODK_CENTRAL_FORM_ID}/submissions`
        : '');
  }
  if (provider === 'surveycto') {
    return process.env.SURVEYCTO_DATA_URL
      || (process.env.SURVEYCTO_FORM_ID
        ? `${dataPlatforms[provider].baseURL}/api/v2/forms/data/wide/json/${process.env.SURVEYCTO_FORM_ID}`
        : '');
  }
  if (provider === 'ona') {
    return process.env.ONA_DATA_URL
      || (process.env.ONA_FORM_ID
        ? `${dataPlatforms[provider].baseURL}/data/${process.env.ONA_FORM_ID}`
        : '');
  }
  return process.env.GOOGLE_SHEETS_CSV_URL || '';
};

const getKoboForms = () => {
  const forms = [
    { type: 'bmu', assetId: process.env.KOBO_BMU_FORM_ID || process.env.KOBO_FORM_ID },
    { type: 'inspection', assetId: process.env.KOBO_INSPECTION_FORM_ID },
    { type: 'cooperative', assetId: process.env.KOBO_COOPERATIVE_FORM_ID },
  ].filter((form) => typeof form.assetId === 'string' && form.assetId.trim())
    .map((form) => ({ ...form, assetId: form.assetId.trim() }));

  if (forms.length || !process.env.KOBO_DATA_URL) return forms;
  return [{ type: 'bmu', dataUrl: process.env.KOBO_DATA_URL.trim() }];
};

const isPlatformConfigured = (provider) => {
  if (provider === 'team-collection') return true;
  if (provider === 'google-sheets') return Boolean(process.env.GOOGLE_SHEETS_CSV_URL);
  if (provider === 'kobo') {
    return Boolean(dataPlatforms.kobo.baseURL && dataPlatforms.kobo.apiToken.trim() && getKoboForms().length);
  }
  const platform = dataPlatforms[provider];
  return Boolean(platform?.baseURL && platform.username && platform.password && getDataUrl(provider));
};

// ==================== API ENDPOINTS ====================

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

app.get('/api/auth/setup-status', async (req, res) => {
  try {
    await loadUsers();
    res.json({
      ready: users.some((user) => user.role === 'admin' && user.active),
      adminEnvironmentRequired: users.length === 0,
    });
  } catch (error) {
    res.status(503).json({
      ready: false,
      error: error.message,
    });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    await loadUsers();
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const attemptKey = `${req.ip || req.socket.remoteAddress || 'unknown'}:${username.toLowerCase()}`;
    const attempt = loginAttempts.get(attemptKey);
    if (attempt?.blockedUntil > Date.now()) {
      return res.status(429).json({ success: false, error: 'Too many sign-in attempts. Try again in 15 minutes.' });
    }

    const user = users.find((item) => item.username.toLowerCase() === username.toLowerCase());
    const passwordMatches = user?.passwordHash
      ? await verifyPassword(password, user.passwordHash)
      : false;
    if (!user || !user.active || !passwordMatches) {
      const failures = attempt && Date.now() - attempt.startedAt < 15 * 60 * 1000 ? attempt.failures + 1 : 1;
      loginAttempts.set(attemptKey, {
        startedAt: attempt?.startedAt || Date.now(),
        failures,
        blockedUntil: failures >= 10 ? Date.now() + 15 * 60 * 1000 : 0,
      });
      return res.status(401).json({ success: false, error: 'Username or password is incorrect' });
    }

    loginAttempts.delete(attemptKey);
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
    sessions.set(tokenHash, { userId: user.id, expiresAt });
    res.setHeader('Set-Cookie', sessionCookie(token, 8 * 60 * 60));
    res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error('Sign-in error:', error.message);
    res.status(503).json({ success: false, error: 'Sign-in is unavailable. Check the initial admin setup.' });
  }
});

app.use('/api', authenticateRequest);

app.get('/api/auth/me', (req, res) => {
  res.json({ user: publicUser(req.authUser) });
});

app.post('/api/auth/logout', (req, res) => {
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith('fishmonitor_session='));
  const token = cookie?.slice('fishmonitor_session='.length);
  if (token) sessions.delete(createHash('sha256').update(token).digest('hex'));
  res.setHeader('Set-Cookie', sessionCookie('', 0));
  res.json({ success: true });
});

app.post('/api/auth/change-password', async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validPassword(newPassword)) {
    return res.status(400).json({ success: false, error: 'New password must be between 12 and 256 characters' });
  }
  if (typeof currentPassword !== 'string' || !await verifyPassword(currentPassword, req.authUser.passwordHash)) {
    return res.status(401).json({ success: false, error: 'Current password is incorrect' });
  }
  try {
    req.authUser.passwordHash = await hashPassword(newPassword);
    await saveUsers();
    for (const [hash, session] of sessions) {
      if (session.userId === req.authUser.id) sessions.delete(hash);
    }
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    sessions.set(tokenHash, { userId: req.authUser.id, expiresAt: Date.now() + 8 * 60 * 60 * 1000 });
    res.setHeader('Set-Cookie', sessionCookie(token, 8 * 60 * 60));
    res.json({ success: true, message: 'Password updated' });
  } catch (error) {
    console.error('Password update failed:', error.message);
    res.status(500).json({ success: false, error: 'Could not update password' });
  }
});

app.get('/api/users', requireRoles('admin'), (req, res) => {
  res.json(users.map(publicUser).sort((a, b) => a.username.localeCompare(b.username)));
});

app.get('/api/collection-preferences', async (req, res) => {
  try {
    await loadAppSettings();
    res.json(appSettings);
  } catch (error) {
    console.error('Could not load collection preferences:', error.message);
    res.status(500).json({ success: false, error: 'Could not load collection preferences' });
  }
});

app.get('/api/collection-sites', async (req, res) => {
  try {
    await loadCollectionSites();
    res.json(collectionSites.slice().sort((a, b) => a.name.localeCompare(b.name)));
  } catch (error) {
    console.error('Could not load collection sites:', error.message);
    res.status(500).json({ success: false, error: 'Could not load the site register' });
  }
});

app.post('/api/collection-sites', requireRoles('admin'), async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const location = typeof req.body?.location === 'string' ? req.body.location.trim() : '';
  const latitudeValue = req.body?.latitude === '' || req.body?.latitude === undefined || req.body?.latitude === null
    ? undefined
    : Number(req.body.latitude);
  const longitudeValue = req.body?.longitude === '' || req.body?.longitude === undefined || req.body?.longitude === null
    ? undefined
    : Number(req.body.longitude);

  if (!name || name.length > 160) {
    return res.status(400).json({ success: false, error: 'Site name is required and must be 160 characters or fewer' });
  }
  if (!location || location.length > 160) {
    return res.status(400).json({ success: false, error: 'Village/location is required and must be 160 characters or fewer' });
  }
  if ((latitudeValue === undefined) !== (longitudeValue === undefined)
    || (latitudeValue !== undefined
      && (!Number.isFinite(latitudeValue) || latitudeValue < -90 || latitudeValue > 90
        || !Number.isFinite(longitudeValue) || longitudeValue < -180 || longitudeValue > 180))) {
    return res.status(400).json({ success: false, error: 'Enter valid latitude and longitude together, or leave both blank' });
  }

  try {
    await loadCollectionSites();
    if (collectionSites.some((site) => site.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return res.status(409).json({ success: false, error: 'That site is already in the register' });
    }
    const site = {
      id: randomUUID(),
      name,
      location,
      ...(latitudeValue !== undefined ? { latitude: latitudeValue, longitude: longitudeValue } : {}),
    };
    collectionSites = [...collectionSites, site];
    try {
      await saveCollectionSites();
    } catch (error) {
      collectionSites = collectionSites.filter((item) => item.id !== site.id);
      throw error;
    }
    res.status(201).json({ success: true, site });
  } catch (error) {
    console.error('Could not add collection site:', error.message);
    res.status(500).json({ success: false, error: 'Could not save the site register' });
  }
});

app.delete('/api/collection-sites/:id', requireRoles('admin'), async (req, res) => {
  try {
    await loadCollectionSites();
    const site = collectionSites.find((item) => item.id === req.params.id);
    if (!site) return res.status(404).json({ success: false, error: 'Site not found' });
    const previousSites = collectionSites;
    collectionSites = collectionSites.filter((item) => item.id !== site.id);
    try {
      await saveCollectionSites();
    } catch (error) {
      collectionSites = previousSites;
      throw error;
    }
    res.json({ success: true, site });
  } catch (error) {
    console.error('Could not remove collection site:', error.message);
    res.status(500).json({ success: false, error: 'Could not update the site register' });
  }
});

app.put('/api/collection-preferences', requireRoles('admin'), async (req, res) => {
  const { preferredCollectionTool } = req.body || {};
  if (typeof preferredCollectionTool !== 'string' || !validPreferredCollectionTools.has(preferredCollectionTool)) {
    return res.status(400).json({ success: false, error: 'Choose a valid preferred collection tool' });
  }

  try {
    await loadAppSettings();
    const previousSettings = appSettings;
    appSettings = { preferredCollectionTool };
    try {
      await saveAppSettings();
    } catch (error) {
      appSettings = previousSettings;
      throw error;
    }
    res.json(appSettings);
  } catch (error) {
    console.error('Could not save collection preferences:', error.message);
    res.status(500).json({ success: false, error: 'Could not save collection preferences' });
  }
});

app.post('/api/users', requireRoles('admin'), async (req, res) => {
  const { username, password, role } = req.body || {};
  if (!validUsername(username)) {
    return res.status(400).json({ success: false, error: 'Username must be 3–40 letters, numbers, dots, underscores or hyphens' });
  }
  if (!validPassword(password)) {
    return res.status(400).json({ success: false, error: 'Password must be between 12 and 256 characters' });
  }
  if (!['admin', 'executive', 'collector'].includes(role)) {
    return res.status(400).json({ success: false, error: 'Choose admin, executive, or collector role' });
  }
  if (users.some((user) => user.username.toLowerCase() === username.toLowerCase())) {
    return res.status(409).json({ success: false, error: 'That username is already in use' });
  }

  const user = {
    id: randomUUID(),
    username,
    passwordHash: await hashPassword(password),
    role,
    active: true,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  try {
    await saveUsers();
    res.status(201).json({ success: true, user: publicUser(user) });
  } catch (error) {
    users = users.filter((item) => item.id !== user.id);
    console.error('Account creation failed:', error.message);
    res.status(500).json({ success: false, error: 'Could not save the new account' });
  }
});

app.patch('/api/users/:id/active', requireRoles('admin'), async (req, res) => {
  const user = users.find((item) => item.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, error: 'User not found' });
  if (typeof req.body?.active !== 'boolean') {
    return res.status(400).json({ success: false, error: 'Active must be true or false' });
  }
  if (user.id === req.authUser.id && req.body.active === false) {
    return res.status(400).json({ success: false, error: 'You cannot disable your own account' });
  }
  if (user.role === 'admin' && req.body.active === false
      && users.filter((item) => item.role === 'admin' && item.active).length <= 1) {
    return res.status(400).json({ success: false, error: 'At least one active administrator is required' });
  }

  const wasActive = user.active;
  user.active = req.body.active;
  try {
    await saveUsers();
    if (!user.active) {
      for (const [hash, session] of sessions) {
        if (session.userId === user.id) sessions.delete(hash);
      }
    }
    res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    user.active = wasActive;
    console.error('Account update failed:', error.message);
    res.status(500).json({ success: false, error: 'Could not update account' });
  }
});

app.put('/api/users/:id/password', requireRoles('admin'), async (req, res) => {
  const user = users.find((item) => item.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, error: 'User not found' });
  if (!validPassword(req.body?.password)) {
    return res.status(400).json({ success: false, error: 'Password must be between 12 and 256 characters' });
  }
  const oldHash = user.passwordHash;
  user.passwordHash = await hashPassword(req.body.password);
  try {
    await saveUsers();
    for (const [hash, session] of sessions) {
      if (session.userId === user.id) sessions.delete(hash);
    }
    res.json({ success: true, message: 'Password reset. Ask the user to sign in again.' });
  } catch (error) {
    user.passwordHash = oldHash;
    console.error('Password reset failed:', error.message);
    res.status(500).json({ success: false, error: 'Could not reset password' });
  }
});

app.get('/api/collection-records', async (req, res) => {
  try {
    await loadCollectionRecords();
    const visibleRecords = req.authUser.role === 'collector'
      ? collectionRecords.filter((record) => record.enumerator === req.authUser.username)
      : collectionRecords;
    const records = req.query.type
      ? visibleRecords.filter((record) => record.type === req.query.type)
      : visibleRecords;
    res.json(records.slice().sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt)));
  } catch (error) {
    console.error('Could not load collection records:', error.message);
    res.status(500).json({ success: false, error: 'Could not load saved collection records' });
  }
});

app.post('/api/collection-records/import', requireRoles('admin'), async (req, res) => {
  const { type, csv, mapping } = req.body || {};
  const validTypes = ['bmu', 'inspection', 'cooperative'];
  const supportedFields = {
    bmu: ['siteName', 'location', 'latitude', 'longitude', 'members', 'women', 'youth', 'production', 'riskRating', 'notes'],
    inspection: ['siteName', 'location', 'latitude', 'longitude', 'date', 'status', 'findings'],
    cooperative: ['name', 'location', 'latitude', 'longitude', 'members', 'women', 'youth', 'production', 'status', 'notes'],
  };
  const numericFields = new Set(['latitude', 'longitude', 'members', 'women', 'youth', 'production']);

  if (!validTypes.includes(type)) {
    return res.status(400).json({ success: false, error: 'Choose a valid record type' });
  }
  if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > 8 * 1024 * 1024) {
    return res.status(400).json({ success: false, error: 'CSV content is required and must be 8 MB or smaller' });
  }

  const parsed = Papa.parse(csv, { header: true, skipEmptyLines: 'greedy' });
  if (parsed.errors.length) {
    return res.status(400).json({ success: false, error: `Could not parse CSV: ${parsed.errors[0].message}` });
  }
  const headers = parsed.meta.fields || [];
  if (!headers.length) {
    return res.status(400).json({ success: false, error: 'The CSV must include a header row' });
  }
  if (!parsed.data.length) {
    return res.status(400).json({ success: false, error: 'The CSV does not contain any data rows' });
  }
  if (parsed.data.length > 5000) {
    return res.status(400).json({ success: false, error: 'A single import is limited to 5,000 rows' });
  }
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || !mapping.fields || typeof mapping.fields !== 'object' || Array.isArray(mapping.fields)) {
    return res.status(400).json({ success: false, error: 'Choose CSV column mappings before importing' });
  }

  const headerSet = new Set(headers);
  const submittedAtColumn = mapping.submittedAt;
  const externalIdColumn = mapping.externalId || '';
  const enumeratorColumn = mapping.enumerator || '';
  const requiredField = type === 'cooperative' ? 'name' : 'siteName';
  if (typeof submittedAtColumn !== 'string' || !headerSet.has(submittedAtColumn)) {
    return res.status(400).json({ success: false, error: 'Map a valid submission date/time column' });
  }
  if ((externalIdColumn && (typeof externalIdColumn !== 'string' || !headerSet.has(externalIdColumn)))
    || (enumeratorColumn && (typeof enumeratorColumn !== 'string' || !headerSet.has(enumeratorColumn)))) {
    return res.status(400).json({ success: false, error: 'A mapped ID or enumerator column is not in the CSV' });
  }

  const fieldsMapping = mapping.fields;
  const allowedFields = supportedFields[type];
  for (const [fieldKey, column] of Object.entries(fieldsMapping)) {
    if (!allowedFields.includes(fieldKey)) {
      return res.status(400).json({ success: false, error: `Unsupported ${type} field: ${fieldKey}` });
    }
    if (column && (typeof column !== 'string' || !headerSet.has(column))) {
      return res.status(400).json({ success: false, error: `Mapped CSV column for ${fieldKey} was not found` });
    }
  }

  const stagedRecords = [];
  const errors = [];
  const idsInFile = new Set();
  for (const [index, row] of parsed.data.entries()) {
    const rowNumber = index + 2;
    const externalId = externalIdColumn ? String(row[externalIdColumn] || '').trim() : '';
    if (externalId && idsInFile.has(externalId)) {
      errors.push(`Row ${rowNumber}: duplicate ID "${externalId}" in this file`);
      continue;
    }
    if (externalId) idsInFile.add(externalId);

    const submittedAtValue = String(row[submittedAtColumn] || '').trim();
    const submittedAtDate = new Date(submittedAtValue);
    if (!submittedAtValue || Number.isNaN(submittedAtDate.getTime())) {
      errors.push(`Row ${rowNumber}: submission date/time is missing or invalid`);
      continue;
    }

    const fields = {};
    let rowHasInvalidField = false;
    for (const fieldKey of allowedFields) {
      const column = fieldsMapping[fieldKey];
      if (!column) continue;
      const value = String(row[column] ?? '').trim();
      if (!value) continue;
      if (value.length > 4000) {
        errors.push(`Row ${rowNumber}: ${fieldKey} exceeds 4,000 characters`);
        rowHasInvalidField = true;
        break;
      }
      if (numericFields.has(fieldKey)) {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) {
          errors.push(`Row ${rowNumber}: ${fieldKey} must be a valid number`);
          rowHasInvalidField = true;
          break;
        }
        fields[fieldKey] = numericValue;
      } else {
        fields[fieldKey] = value;
      }
    }
    if (rowHasInvalidField) continue;
    if ((!externalId || !externalIdColumn) && (typeof fields[requiredField] !== 'string' || !fields[requiredField].trim())) {
      errors.push(`Row ${rowNumber}: ${requiredField} is required`);
      continue;
    }

    const enumerator = enumeratorColumn ? String(row[enumeratorColumn] || '').trim() : '';
    stagedRecords.push({
      externalId,
      submittedAt: submittedAtDate.toISOString(),
      enumerator: enumerator.slice(0, 80),
      rowNumber,
      fields,
    });
  }
  if (errors.length) {
    return res.status(400).json({
      success: false,
      error: `Import was not applied. ${errors.slice(0, 10).join('; ')}${errors.length > 10 ? `; and ${errors.length - 10} more error(s)` : ''}`,
      errors: errors.slice(0, 10),
    });
  }

  try {
    await loadCollectionRecords();
    const previousRecords = collectionRecords;
    const nextRecords = collectionRecords.slice();
    const recordIndexes = new Map();
    nextRecords.forEach((record, index) => {
      if (record.type === type) {
        recordIndexes.set(`${type}:${record.sourceId || record.id}`, index);
      }
    });
    const missingNamesForNewRecords = stagedRecords.filter((staged) => (
      (typeof staged.fields[requiredField] !== 'string' || !staged.fields[requiredField].trim())
      && (!staged.externalId || !recordIndexes.has(`${type}:${staged.externalId}`))
    ));
    if (missingNamesForNewRecords.length) {
      const missingNameErrors = missingNamesForNewRecords.map((record) => `Row ${record.rowNumber}: ${requiredField} is required for a new record`);
      return res.status(400).json({
        success: false,
        error: `Import was not applied. ${missingNameErrors.slice(0, 10).join('; ')}${missingNameErrors.length > 10 ? `; and ${missingNameErrors.length - 10} more error(s)` : ''}`,
        errors: missingNameErrors.slice(0, 10),
      });
    }

    let inserted = 0;
    let updated = 0;
    for (const staged of stagedRecords) {
      const matchKey = staged.externalId ? `${type}:${staged.externalId}` : '';
      const existingIndex = matchKey ? recordIndexes.get(matchKey) : undefined;
      if (existingIndex !== undefined) {
        const existing = nextRecords[existingIndex];
        nextRecords[existingIndex] = {
          ...existing,
          sourceId: staged.externalId,
          submittedAt: staged.submittedAt,
          enumerator: staged.enumerator || existing.enumerator || req.authUser.username,
          fields: { ...existing.fields, ...staged.fields },
        };
        updated += 1;
      } else {
        const record = {
          id: randomUUID(),
          ...(staged.externalId ? { sourceId: staged.externalId } : {}),
          type,
          enumerator: staged.enumerator || req.authUser.username,
          submittedAt: staged.submittedAt,
          fields: staged.fields,
        };
        nextRecords.push(record);
        if (matchKey) recordIndexes.set(matchKey, nextRecords.length - 1);
        inserted += 1;
      }
    }

    collectionRecords = nextRecords;
    try {
      await saveCollectionRecords();
    } catch (error) {
      collectionRecords = previousRecords;
      throw error;
    }
    res.json({ success: true, inserted, updated, processed: stagedRecords.length });
  } catch (error) {
    console.error('Could not import collection records:', error.message);
    res.status(500).json({ success: false, error: 'Could not save imported records. Check that the server can write to its data folder.' });
  }
});

app.post('/api/collection-records', requireRoles('admin', 'collector'), async (req, res) => {
  const { type, fields } = req.body || {};
  const validTypes = ['bmu', 'inspection', 'cooperative'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ success: false, error: 'Choose a valid record type' });
  }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return res.status(400).json({ success: false, error: 'Record fields are required' });
  }

  const cleanFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(key)) {
      return res.status(400).json({ success: false, error: 'Field names must use letters, numbers, and underscores' });
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      return res.status(400).json({ success: false, error: `Invalid value for ${key}` });
    }
    if (typeof value === 'string' && value.length > 4000) {
      return res.status(400).json({ success: false, error: `${key} must be 4000 characters or fewer` });
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return res.status(400).json({ success: false, error: `Invalid number for ${key}` });
    }
    cleanFields[key] = value;
  }

  const requiredField = type === 'cooperative' ? 'name' : 'siteName';
  if (typeof cleanFields[requiredField] !== 'string' || !cleanFields[requiredField].trim()) {
    return res.status(400).json({ success: false, error: 'Site or cooperative name is required' });
  }
  if (typeof cleanFields.location !== 'string' || !cleanFields.location.trim()) {
    return res.status(400).json({ success: false, error: 'Village or location is required' });
  }
  if (type === 'bmu' || type === 'inspection') {
    try {
      await loadCollectionSites();
    } catch (error) {
      console.error('Could not validate collection site:', error.message);
      return res.status(500).json({ success: false, error: 'Could not load the site register' });
    }
    const registeredSite = collectionSites.find((site) => site.name === cleanFields.siteName.trim());
    if (!registeredSite) {
      return res.status(400).json({ success: false, error: 'Choose a BMU/landing site from the shared site register' });
    }
    if (registeredSite.location !== cleanFields.location.trim()) {
      return res.status(400).json({ success: false, error: 'The selected village does not match the registered site' });
    }
  }

  try {
    await loadCollectionRecords();
    const record = {
      id: randomUUID(),
      type,
      enumerator: req.authUser.username,
      submittedAt: new Date().toISOString(),
      fields: cleanFields,
    };
    collectionRecords.push(record);
    try {
      await saveCollectionRecords();
    } catch (error) {
      collectionRecords = collectionRecords.filter((item) => item.id !== record.id);
      throw error;
    }
    res.status(201).json({ success: true, record });
  } catch (error) {
    console.error('Could not save collection record:', error.message);
    res.status(500).json({ success: false, error: 'Could not save record. Check that the server can write to its data folder.' });
  }
});

app.use('/api', requireRoles('admin', 'executive'));

app.get('/api/platforms', (req, res) => {
  res.json({
    platforms: Object.entries(dataPlatforms).map(([id, platform]) => ({
      id,
      label: platform.label,
      configured: isPlatformConfigured(id),
    })),
  });
});

const fetchPlatformRecords = async (provider) => {
  if (provider === 'team-collection') {
    await loadCollectionRecords();
    return collectionRecords
      .filter((record) => record.type === 'bmu')
      .map((record) => ({
        ...record.fields,
        _id: record.id,
      }));
  }
  if (provider === 'kobo') {
    const { baseURL, apiToken } = dataPlatforms.kobo;
    const apiOrigin = new URL(baseURL).origin;
    const records = [];

    for (const form of getKoboForms()) {
      const base = `${baseURL.replace(/\/+$/, '')}/`;
      const url = form.dataUrl
        ? new URL(form.dataUrl)
        : new URL(`assets/${encodeURIComponent(form.assetId)}/data/`, base);
      if (url.origin !== apiOrigin) {
        throw new Error('Kobo data URLs must use the configured Kobo server');
      }
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '1000');

      let nextUrl = url;
      const visitedUrls = new Set();
      while (nextUrl) {
        if (nextUrl.origin !== apiOrigin) {
          throw new Error('Kobo returned a pagination URL on an unexpected server');
        }
        if (visitedUrls.has(nextUrl.href)) {
          throw new Error('Kobo pagination returned the same page more than once');
        }
        visitedUrls.add(nextUrl.href);

        const response = await axios.get(nextUrl.href, {
          timeout: 30000,
          headers: { Authorization: `Token ${apiToken}` },
        });
        const page = response.data;
        const pageRecords = Array.isArray(page) ? page : page?.results;
        if (!Array.isArray(pageRecords)) {
          throw new Error('Kobo returned an unreadable submissions response');
        }
        records.push(...pageRecords.map((record) => ({ type: form.type, record })));
        nextUrl = typeof page?.next === 'string' && page.next ? new URL(page.next, nextUrl) : null;
      }
    }

    return records;
  }

  const dataUrl = getDataUrl(provider);
  if (!dataUrl) {
    throw new Error(`${dataPlatforms[provider]?.label || provider} data URL or form ID is not configured`);
  }

  if (provider === 'google-sheets') {
    const response = await axios.get(dataUrl, { timeout: 30000 });
    const parsed = Papa.parse(String(response.data), { header: true, skipEmptyLines: true });
    if (parsed.errors.length) throw new Error(parsed.errors[0].message);
    return parsed.data;
  }

  const platform = dataPlatforms[provider];
  if (!platform?.username || !platform.password) {
    throw new Error(`${platform?.label || provider} username and password are not configured`);
  }

  const response = await axios.get(dataUrl, {
    timeout: 30000,
    auth: { username: platform.username, password: platform.password },
  });

  if (Array.isArray(response.data)) return response.data;
  if (Array.isArray(response.data.results)) return response.data.results;
  if (Array.isArray(response.data.data)) return response.data.data;
  if (response.data && typeof response.data === 'object') return [response.data];
  throw new Error('The platform returned no readable records');
};

const firstValue = (record, names) => {
  for (const name of names) {
    if (record[name] !== undefined && record[name] !== null && record[name] !== '') return record[name];
  }
  return undefined;
};

const normalizeAndImportRecords = async (records, provider) => {
  let imported = 0;
  for (const result of records) {
    const type = provider === 'kobo' ? result.type : 'bmu';
    const record = provider === 'kobo' ? result.record : result;
    const recordId = firstValue(record, ['_id', '_uuid', 'id', 'submission_id', 'instanceID', 'uuid']);

    if (type === 'inspection') {
      const site = firstValue(record, ['site_name', 'siteName', 'bmu_name', 'name', 'site']);
      if (!site) continue;
      const inspectedDate = firstValue(record, ['inspection_date', 'date', 'last_inspection_date']);
      const parsedDate = inspectedDate ? new Date(inspectedDate) : null;
      const normalized = {
        odkId: `${provider}-${type}-${recordId || site}`,
        site: String(site),
        date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : undefined,
        inspector: firstValue(record, ['inspector_name', 'inspector']),
        status: firstValue(record, ['inspection_status', 'status', 'result']),
        findings: firstValue(record, ['findings', 'notes']),
        rawData: record,
      };
      if (databaseIsConnected()) {
        await Inspection.findOneAndUpdate({ odkId: normalized.odkId }, normalized, { upsert: true });
      } else {
        memoryStore.inspections.set(normalized.odkId, normalized);
      }
      imported++;
      continue;
    }

    if (type === 'cooperative') {
      const name = firstValue(record, ['cooperative_name', 'cooperativeName', 'coop_name', 'name']);
      if (!name) continue;
      const normalized = {
        odkId: `${provider}-${type}-${recordId || name}`,
        name: String(name),
        members: Number(firstValue(record, ['total_members', 'members', 'Members'])) || 0,
        women: Number(firstValue(record, ['women_members', 'women', 'Women'])) || 0,
        youth: Number(firstValue(record, ['youth_members', 'youth', 'Youth'])) || 0,
        production: Number(firstValue(record, ['monthly_production', 'production', 'Production'])) || 0,
        status: firstValue(record, ['status', 'cooperative_status']),
        rawData: record,
      };
      if (databaseIsConnected()) {
        await Cooperative.findOneAndUpdate({ odkId: normalized.odkId }, normalized, { upsert: true });
      } else {
        memoryStore.cooperatives.set(normalized.odkId, normalized);
      }
      imported++;
      continue;
    }

    const name = firstValue(record, ['bmu_name', 'name', 'siteName', 'BMU Name', 'bmu', 'site_name', 'facility_name']);
    const latLng = firstValue(record, ['gps_location', 'coordinates', 'gps', 'location']);
    let lat = Number(firstValue(record, ['lat', 'latitude', 'Latitude']));
    let lng = Number(firstValue(record, ['lng', 'longitude', 'Longitude']));
    if ((!lat || !lng) && typeof latLng === 'string') {
      const parts = latLng.trim().split(/\s+/);
      lat = Number.parseFloat(parts[0]) || 0;
      lng = Number.parseFloat(parts[1]) || 0;
    }

    const members = Number(firstValue(record, ['total_members', 'members', 'Members'])) || 0;
    const women = Number(firstValue(record, ['women_members', 'women', 'Women'])) || 0;
    const youth = Number(firstValue(record, ['youth_members', 'youth', 'Youth'])) || 0;
    const production = Number(firstValue(record, ['monthly_production', 'production', 'Production'])) || 0;

    if (!name) continue;
    const normalized = {
      odkId: `${provider}-bmu-${recordId || name}`,
      name: String(name),
      lat,
      lng,
      members,
      women,
      youth,
      production,
      lastInspection: firstValue(record, ['last_inspection_date', 'inspection_date', 'lastInspection']) || undefined,
      riskRating: firstValue(record, ['risk_assessment', 'riskRating', 'risk']) || 'Medium',
      rawData: record,
    };
    if (databaseIsConnected()) {
      await BMU.findOneAndUpdate(
        { odkId: normalized.odkId },
        normalized,
        { upsert: true }
      );
    } else {
      memoryStore.bmus.set(normalized.odkId, normalized);
    }
    imported++;
  }
  return imported;
};

const databaseIsConnected = () => mongoose.connection.readyState === 1;
const odkIsConfigured = () => Boolean(
  process.env.ODK_USERNAME
  && process.env.ODK_PASSWORD
);

// Sync data from ODK/KoboToolbox
app.post('/api/sync', async (req, res) => {
  try {
    console.log('Starting ODK data sync...');
    if (!odkIsConfigured()) {
      return res.status(400).json({
        success: false,
        message: 'ODK credentials are not configured',
        error: 'Add ODK_USERNAME and ODK_PASSWORD to the .env file',
        recordsImported: 0,
      });
    }

    if (!databaseIsConnected()) {
      return res.status(503).json({
        success: false,
        message: 'MongoDB is not connected',
        error: 'Start MongoDB or configure MONGODB_URI',
        recordsImported: 0,
      });
    }

    const syncLog = new SyncLog({
      status: 'in_progress',
      recordsImported: 0,
      errors: [],
    });

    let recordsImported = 0;
    const errors = [];

    // Fetch BMU data from ODK form (form ID: bmu_monitoring)
    try {
      const bmuResponse = await odkClient.get('/forms/bmu_monitoring/data.json');
      const bmuRecords = bmuResponse.data;

      for (const record of bmuRecords) {
        await BMU.findOneAndUpdate(
          { odkId: record._id },
          {
            odkId: record._id,
            name: record.bmu_name || '',
            lat: parseFloat(record.gps_location?.split(' ')[0]) || 0,
            lng: parseFloat(record.gps_location?.split(' ')[1]) || 0,
            members: parseInt(record.total_members) || 0,
            women: parseInt(record.women_members) || 0,
            youth: parseInt(record.youth_members) || 0,
            production: parseFloat(record.monthly_production) || 0,
            lastInspection: record.last_inspection_date || new Date(),
            riskRating: record.risk_assessment || 'Medium',
            rawData: record,
          },
          { upsert: true }
        );
        recordsImported++;
      }
      console.log(`✓ Imported ${recordsImported} BMU records`);
    } catch (err) {
      errors.push(`BMU sync error: ${err.message}`);
      console.error('BMU sync error:', err.message);
    }

    // Fetch Inspection data
    try {
      const inspectionResponse = await odkClient.get('/forms/inspection_form/data.json');
      const inspectionRecords = inspectionResponse.data;

      for (const record of inspectionRecords) {
        await Inspection.findOneAndUpdate(
          { odkId: record._id },
          {
            odkId: record._id,
            site: record.site_name || '',
            date: record.inspection_date || new Date(),
            inspector: record.inspector_name || '',
            status: record.inspection_status || 'Pending',
            findings: record.findings || '',
            rawData: record,
          },
          { upsert: true }
        );
        recordsImported++;
      }
      console.log(`✓ Imported inspection records`);
    } catch (err) {
      errors.push(`Inspection sync error: ${err.message}`);
      console.error('Inspection sync error:', err.message);
    }

    // Fetch Cooperative data
    try {
      const cooperativeResponse = await odkClient.get('/forms/cooperative_form/data.json');
      const cooperativeRecords = cooperativeResponse.data;

      for (const record of cooperativeRecords) {
        await Cooperative.findOneAndUpdate(
          { odkId: record._id },
          {
            odkId: record._id,
            name: record.cooperative_name || record.name || '',
            members: parseInt(record.total_members) || 0,
            women: parseInt(record.women_members) || 0,
            youth: parseInt(record.youth_members) || 0,
            production: parseFloat(record.monthly_production) || 0,
            status: record.status || 'Active',
            rawData: record,
          },
          { upsert: true }
        );
        recordsImported++;
      }
      console.log(`✓ Imported ${cooperativeRecords.length} cooperative records`);
    } catch (err) {
      errors.push(`Cooperative sync error: ${err.message}`);
      console.error('Cooperative sync error:', err.message);
    }

    syncLog.status = 'completed';
    syncLog.recordsImported = recordsImported;
    syncLog.errors = errors;
    syncLog.details = `Successfully synced ${recordsImported} records from ODK/KoboToolbox`;
    await syncLog.save();

    res.json({
      success: true,
      message: 'Sync completed',
      recordsImported,
      errors: errors.length > 0 ? errors : null,
      timestamp: new Date(),
    });
  } catch (error) {
    console.error('Sync error:', error);
    if (databaseIsConnected()) {
      try {
        await SyncLog.create({
          status: 'failed',
          recordsImported: 0,
          errors: [error.message],
          details: 'Sync operation failed',
        });
      } catch (logError) {
        console.error('Could not save sync log:', logError.message);
      }
    }

    res.status(500).json({
      success: false,
      message: 'Sync failed',
      error: error.message,
    });
  }
});

// Get all BMUs
app.get('/api/bmus', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      return res.json([...memoryStore.bmus.values()].sort((a, b) => a.name.localeCompare(b.name)));
    }
    const bmus = await BMU.find().sort({ name: 1 });
    res.json(bmus);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get all data (BMUs) - Generic data endpoint
app.get('/api/data', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      const bmus = [...memoryStore.bmus.values()];
      return res.json({
        success: true,
        data: bmus,
        count: bmus.length,
        timestamp: new Date(),
      });
    }
    const bmus = await BMU.find().sort({ name: 1 });
    res.json({
      success: true,
      data: bmus,
      count: bmus.length,
      timestamp: new Date(),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get all inspections
app.get('/api/inspections', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      return res.json([...memoryStore.inspections.values()]);
    }
    const inspections = await Inspection.find().sort({ date: -1 });
    res.json(inspections);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get all cooperatives
app.get('/api/cooperatives', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      return res.json([...memoryStore.cooperatives.values()]);
    }
    const cooperatives = await Cooperative.find().sort({ name: 1 });
    res.json(cooperatives);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get sync logs
app.get('/api/sync-logs', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      return res.json([...memoryStore.syncLogs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 10));
    }
    const logs = await SyncLog.find().sort({ timestamp: -1 }).limit(10);
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get latest sync status
app.get('/api/sync-status', async (req, res) => {
  try {
    if (!databaseIsConnected()) {
      const latestSync = [...memoryStore.syncLogs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
      if (!latestSync) {
        return res.json({ status: 'never_synced', message: 'No sync has been performed yet' });
      }
      return res.json(latestSync);
    }
    const latestSync = await SyncLog.findOne().sort({ timestamp: -1 });
    if (!latestSync) {
      return res.json({ status: 'never_synced', message: 'No sync has been performed yet' });
    }
    res.json(latestSync);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/test-data-platform/:provider', async (req, res) => {
  const { provider } = req.params;
  const platform = dataPlatforms[provider];
  if (!platform) return res.status(400).json({ success: false, error: 'Unknown data collection platform' });

  try {
    if (!isPlatformConfigured(provider)) {
      return res.status(400).json({
        success: false,
        message: `${platform.label} is not configured`,
        error: `Add the ${platform.label} connection values to .env`,
      });
    }
    const records = await fetchPlatformRecords(provider);
    res.json({
      success: true,
      message: `${platform.label} connection successful`,
      recordsAvailable: records.length,
    });
  } catch (error) {
    res.status(502).json({
      success: false,
      message: `${platform.label} connection failed`,
      error: error.response?.data?.detail || error.response?.statusText || error.message,
    });
  }
});

app.post('/api/sync-platform/:provider', async (req, res) => {
  const { provider } = req.params;
  const platform = dataPlatforms[provider];
  if (!platform) return res.status(400).json({ success: false, error: 'Unknown data collection platform' });
  if (!isPlatformConfigured(provider)) {
    return res.status(400).json({
      success: false,
      message: `${platform.label} is not configured`,
      error: `Add the ${platform.label} connection values to .env`,
      recordsImported: 0,
    });
  }

  try {
    const records = await fetchPlatformRecords(provider);
    const recordsImported = await normalizeAndImportRecords(records, provider);
    const log = {
      status: 'completed',
      recordsImported,
      errors: [],
      provider,
      timestamp: new Date(),
      details: `Successfully synced ${recordsImported} records from ${platform.label}`,
    };
    if (databaseIsConnected()) await SyncLog.create(log);
    else memoryStore.syncLogs.push(log);
    res.json({
      success: true,
      message: `${platform.label} sync completed`,
      recordsImported,
      timestamp: new Date(),
    });
  } catch (error) {
    const log = {
      status: 'failed',
      recordsImported: 0,
      errors: [error.message],
      provider,
      timestamp: new Date(),
      details: `${platform.label} sync failed`,
    };
    if (databaseIsConnected()) {
      await SyncLog.create(log).catch(() => undefined);
    } else {
      memoryStore.syncLogs.push(log);
    }
    res.status(502).json({
      success: false,
      message: `${platform.label} sync failed`,
      error: error.response?.data?.detail || error.response?.statusText || error.message,
      recordsImported: 0,
    });
  }
});

app.post('/api/sync-all-platforms', async (req, res) => {
  const results = [];
  for (const [provider, platform] of Object.entries(dataPlatforms)) {
    if (!isPlatformConfigured(provider)) {
      results.push({ provider, label: platform.label, success: false, message: 'Not configured' });
      continue;
    }
    try {
      const records = await fetchPlatformRecords(provider);
      const recordsImported = await normalizeAndImportRecords(records, provider);
      const log = {
        status: 'completed',
        recordsImported,
        errors: [],
        provider,
        timestamp: new Date(),
        details: `Successfully synced ${recordsImported} records from ${platform.label}`,
      };
      if (databaseIsConnected()) await SyncLog.create(log);
      else memoryStore.syncLogs.push(log);
      results.push({ provider, label: platform.label, success: true, recordsImported });
    } catch (error) {
      results.push({
        provider,
        label: platform.label,
        success: false,
        error: error.response?.data?.detail || error.response?.statusText || error.message,
      });
    }
  }

  const configuredResults = results.filter((result) => result.message !== 'Not configured');
  const unconfiguredCount = results.length - configuredResults.length;
  const success = configuredResults.length > 0 && configuredResults.every((result) => result.success);
  res.json({
    success,
    results,
    configuredCount: configuredResults.length,
    unconfiguredCount,
  });
});

// Test ODK connection
app.post('/api/test-odk-connection', async (req, res) => {
  try {
    if (!odkIsConfigured()) {
      return res.status(400).json({
        success: false,
        message: 'ODK connection not configured',
        error: 'Add ODK_USERNAME and ODK_PASSWORD to the .env file',
      });
    }
    const response = await odkClient.get('/users/current');
    res.json({
      success: true,
      message: 'ODK connection successful',
      user: response.data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'ODK connection failed',
      error: error.message,
    });
  }
});

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(projectDirectory, 'dist')));
}

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'API endpoint not found' });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request body exceeds the allowed size' });
  }
  if (error.status === 400) {
    return res.status(400).json({ success: false, error: 'Request body must contain valid JSON' });
  }
  console.error('Unhandled API error:', error.message);
  res.status(500).json({ success: false, error: 'An unexpected server error occurred' });
});

// ==================== SERVER START ====================

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  connectDatabase()
    .catch((error) => console.log('✗ MongoDB connection error:', error.message));

  app.listen(PORT, () => {
    console.log(`\n🎣 Fisheries Monitoring Backend Server`);
    console.log(`📊 Running on http://localhost:${PORT}`);
  });
}

export default app;
