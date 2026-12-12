import { useCallback, useEffect, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import Papa from 'papaparse';
import { AccountManagement, ChangePasswordForm, LoginPage } from './Auth.jsx';

// Custom marker icons
const createMarkerIcon = (color) => {
  return L.icon({
    iconUrl: `data:image/svg+xml;base64,${btoa(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
        <circle cx="16" cy="16" r="12" fill="${color}" stroke="white" stroke-width="2"/>
      </svg>
    `)}`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });
};

const readApiResponse = async (response) => {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Server returned ${response.status} ${response.statusText}`);
  }
  return response.json();
};

const getMonthKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const getMonthLabel = (date) => date.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });

const collectionToolOptions = [
  { id: 'team-collection', label: 'Built-in Team Collection' },
  { id: 'odk-central', label: 'ODK Central' },
  { id: 'kobo', label: 'KoboToolbox' },
  { id: 'surveycto', label: 'SurveyCTO' },
  { id: 'ona', label: 'ONA' },
  { id: 'google-sheets', label: 'Google Sheets' },
];

const getUniqueOptions = (values) => {
  const options = new Map();
  values.forEach((value) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    const key = trimmed.toLocaleLowerCase();
    if (trimmed && !options.has(key)) options.set(key, trimmed);
  });
  return [...options.values()].sort((a, b) => a.localeCompare(b));
};

const collectionFormFields = {
  bmu: [
    { key: 'siteName', label: 'BMU / landing-site name', required: true },
    { key: 'location', label: 'Village / location', required: true },
    { key: 'latitude', label: 'Latitude', type: 'number' },
    { key: 'longitude', label: 'Longitude', type: 'number' },
    { key: 'members', label: 'Total members', type: 'number' },
    { key: 'women', label: 'Women members', type: 'number' },
    { key: 'youth', label: 'Youth members', type: 'number' },
    { key: 'production', label: 'Monthly production (tons)', type: 'number' },
    { key: 'riskRating', label: 'Risk rating', type: 'select', options: ['Low', 'Medium', 'High'] },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ],
  inspection: [
    { key: 'siteName', label: 'BMU / site name', required: true },
    { key: 'location', label: 'Village / location', required: true },
    { key: 'latitude', label: 'Latitude', type: 'number' },
    { key: 'longitude', label: 'Longitude', type: 'number' },
    { key: 'date', label: 'Inspection date', type: 'date' },
    { key: 'status', label: 'Inspection result', type: 'select', options: ['Passed', 'Needs follow-up', 'Failed'] },
    { key: 'findings', label: 'Findings and required actions', type: 'textarea' },
  ],
  cooperative: [
    { key: 'name', label: 'Cooperative name', required: true },
    { key: 'location', label: 'Village / location', required: true },
    { key: 'latitude', label: 'Latitude', type: 'number' },
    { key: 'longitude', label: 'Longitude', type: 'number' },
    { key: 'members', label: 'Total members', type: 'number' },
    { key: 'women', label: 'Women members', type: 'number' },
    { key: 'youth', label: 'Youth members', type: 'number' },
    { key: 'production', label: 'Monthly production (tons)', type: 'number' },
    { key: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive', 'Needs support'] },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ],
};

const csvMetadataAliases = {
  externalId: ['id', 'record_id', 'submission_id', 'instance_id', 'uuid', '_id', '_uuid'],
  submittedAt: ['submitted_at', 'submission_time', '_submission_time', 'created_at', 'timestamp', 'datetime', 'date', 'start'],
  enumerator: ['enumerator', 'collector', 'submitted_by', 'username', 'user', 'interviewer', 'operator'],
};

const csvFieldAliases = {
  siteName: ['site_name', 'bmu_name', 'landing_site', 'landing_site_name', 'site', 'bmu', 'name'],
  name: ['cooperative_name', 'cooperative', 'group_name', 'name'],
  location: ['location', 'village', 'community'],
  latitude: ['latitude', 'lat', 'gps_latitude'],
  longitude: ['longitude', 'long', 'lng', 'lon', 'gps_longitude'],
  members: ['members', 'total_members', 'member_count', 'number_of_members'],
  women: ['women', 'women_members', 'female_members'],
  youth: ['youth', 'youth_members'],
  production: ['production', 'monthly_production', 'production_tons', 'production_tonnes', 'tons'],
  riskRating: ['risk_rating', 'risk', 'risk_level'],
  notes: ['notes', 'comments', 'remarks'],
  date: ['inspection_date', 'date'],
  status: ['status', 'inspection_status', 'result', 'compliance_status'],
  findings: ['findings', 'observations', 'action_required', 'required_actions'],
};

const normalizeCsvHeader = (header) => String(header).replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const findCsvHeader = (headers, aliases) => {
  const normalizedAliases = new Set(aliases.map(normalizeCsvHeader));
  return headers.find((header) => normalizedAliases.has(normalizeCsvHeader(header))) || '';
};

const createCsvColumnMapping = (headers, type) => ({
  externalId: findCsvHeader(headers, csvMetadataAliases.externalId),
  submittedAt: findCsvHeader(headers, csvMetadataAliases.submittedAt),
  enumerator: findCsvHeader(headers, csvMetadataAliases.enumerator),
  fields: Object.fromEntries(collectionFormFields[type].map(({ key }) => [
    key,
    findCsvHeader(headers, csvFieldAliases[key] || [key]),
  ])),
});

export default function App() {
  const [activePage, setActivePage] = useState('collect');
  const [authUser, setAuthUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authSetupRequired, setAuthSetupRequired] = useState(false);
  const [authSetupError, setAuthSetupError] = useState('');
  const [managedUsers, setManagedUsers] = useState([]);
  const [authError, setAuthError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [syncStatus, setSyncStatus] = useState(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncLogs, setSyncLogs] = useState([]);
  const [selectedPlatform, setSelectedPlatform] = useState('team-collection');
  const [platforms, setPlatforms] = useState([]);
  const [collectionType, setCollectionType] = useState('bmu');
  const [collectionForm, setCollectionForm] = useState({});
  const [collectionSites, setCollectionSites] = useState([]);
  const [siteDirectoryForm, setSiteDirectoryForm] = useState({ name: '', location: '', latitude: '', longitude: '' });
  const [siteDirectoryMessage, setSiteDirectoryMessage] = useState(null);
  const [isSavingSiteDirectory, setIsSavingSiteDirectory] = useState(false);
  const [removingSiteId, setRemovingSiteId] = useState('');
  const [collectionRecords, setCollectionRecords] = useState([]);
  const [collectionMessage, setCollectionMessage] = useState(null);
  const [isSubmittingRecord, setIsSubmittingRecord] = useState(false);
  const [isCapturingLocation, setIsCapturingLocation] = useState(false);
  const [locationCaptureMessage, setLocationCaptureMessage] = useState('');
  const [preferredCollectionTool, setPreferredCollectionTool] = useState('team-collection');
  const [draftPreferredCollectionTool, setDraftPreferredCollectionTool] = useState('team-collection');
  const [preferenceMessage, setPreferenceMessage] = useState(null);
  const [isSavingCollectionPreference, setIsSavingCollectionPreference] = useState(false);
  const [bmuData, setBmuData] = useState([]);
  const [cooperativeData, setCooperativeData] = useState([]);
  const [inspectionData, setInspectionData] = useState([]);
  const [reportDate, setReportDate] = useState(() => new Date());
  const [selectedReportMonth, setSelectedReportMonth] = useState(() => getMonthKey(new Date()));
  const [csvImportType, setCsvImportType] = useState('bmu');
  const [csvImportFile, setCsvImportFile] = useState(null);
  const [csvImportHeaders, setCsvImportHeaders] = useState([]);
  const [csvImportPreviewRows, setCsvImportPreviewRows] = useState([]);
  const [csvImportMapping, setCsvImportMapping] = useState(() => createCsvColumnMapping([], 'bmu'));
  const [csvImportMessage, setCsvImportMessage] = useState(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);

  const menuItems = [
    { id: 'collect', label: '📝 Field Data Collection', icon: '📝' },
    { id: 'dashboard', label: '🏠 Executive Dashboard', icon: '🏠' },
    { id: 'gis', label: '🗺 GIS Monitoring', icon: '🗺' },
    { id: 'sites', label: '🐟 Fish Drying Sites', icon: '🐟' },
    { id: 'cooperatives', label: '👥 Cooperatives', icon: '👥' },
    { id: 'bmus', label: '⚓ BMUs', icon: '⚓' },
    { id: 'analytics', label: '📈 Performance Analytics', icon: '📈' },
    { id: 'inspections', label: '📋 Inspections', icon: '📋' },
    { id: 'revenue', label: '💰 Revenue Tracking', icon: '💰' },
    { id: 'reports', label: '📄 Reports', icon: '📄' },
    { id: 'datasync', label: '🔄 Digital Data Sync', icon: '🔄' },
    { id: 'settings', label: '⚙ Settings', icon: '⚙' },
    { id: 'users', label: '👤 User Accounts', icon: '👤' },
  ];

  const [sortColumn, setSortColumn] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');

  useEffect(() => {
    let currentMonth = new Date().getMonth();
    let currentYear = new Date().getFullYear();
    const intervalId = window.setInterval(() => {
      const now = new Date();
      if (now.getMonth() === currentMonth && now.getFullYear() === currentYear) return;
      currentMonth = now.getMonth();
      currentYear = now.getFullYear();
      setReportDate(now);
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    setSelectedReportMonth(getMonthKey(reportDate));
  }, [reportDate]);

  useEffect(() => {
    let active = true;
    const checkAuthentication = async () => {
      try {
        const setupResponse = await fetch('/api/auth/setup-status');
        const setup = await readApiResponse(setupResponse);
        if (!setupResponse.ok) {
          if (active) {
            setAuthSetupRequired(setupResponse.status === 503);
            setAuthSetupError(setup.error || 'Could not check administrator setup');
          }
          return;
        }
        if (!active) return;
        setAuthSetupRequired(!setup.ready);
        setAuthSetupError(setup.error || '');

        const response = await fetch('/api/auth/me');
        if (response.ok) {
          const result = await readApiResponse(response);
          if (active) {
            setAuthUser(result.user);
            setActivePage(result.user.role === 'collector' ? 'collect' : 'dashboard');
          }
        } else if (active) {
          setAuthUser(null);
        }
      } catch (error) {
        if (active) setAuthSetupError(error.message);
      } finally {
        if (active) setAuthChecked(true);
      }
    };
    checkAuthentication();
    return () => { active = false; };
  }, []);

  const signIn = async (credentials) => {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    const result = await readApiResponse(response);
    if (!response.ok) throw new Error(result.error || 'Sign-in failed');
    setAuthUser(result.user);
    setAuthError('');
    setActivePage(result.user.role === 'collector' ? 'collect' : 'dashboard');
  };

  const signOut = async () => {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not end the session');
      setAuthError('');
      setAuthUser(null);
      setActivePage('collect');
      setManagedUsers([]);
    } catch (error) {
      setAuthError(`Sign-out failed: ${error.message}`);
    }
  };

  const reloadManagedUsers = async () => {
    const response = await fetch('/api/users');
    const result = await readApiResponse(response);
    if (!response.ok) throw new Error(result.error || 'Could not load user accounts');
    setManagedUsers(result);
  };

  const refreshCollectionRecords = async () => {
    const response = await fetch('/api/collection-records');
    const records = await readApiResponse(response);
    if (!response.ok) throw new Error(records.error || 'Could not load team submissions');
    setCollectionRecords(records);
  };

  useEffect(() => {
    if (!authUser) return undefined;
    const refresh = () => refreshCollectionRecords().catch((error) => {
      setCollectionMessage({ success: false, text: error.message });
    });
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => window.clearInterval(timer);
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch('/api/collection-sites');
        const sites = await readApiResponse(response);
        if (!response.ok) throw new Error(sites.error || 'Could not load the site register');
        if (active) setCollectionSites(sites);
      } catch (error) {
        if (active) setSiteDirectoryMessage({ success: false, text: error.message });
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return undefined;
    let active = true;
    fetch('/api/collection-preferences')
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (!response.ok) throw new Error(result.error || 'Could not load collection preferences');
        return result;
      })
      .then(({ preferredCollectionTool: tool }) => {
        if (!active) return;
        setPreferredCollectionTool(tool);
        setDraftPreferredCollectionTool(tool);
      })
      .catch((error) => {
        if (active) setPreferenceMessage({ success: false, text: error.message });
      });
    return () => { active = false; };
  }, [authUser]);

  useEffect(() => {
    if (!authUser || authUser.role === 'collector') return undefined;
    const loadData = async () => {
      const [bmus, cooperatives, inspections, logs, status, platformList, users] = await Promise.all([
        fetch('/api/bmus').then(r => r.ok ? r.json() : []).catch(() => []),
        fetch('/api/cooperatives').then(r => r.ok ? r.json() : []).catch(() => []),
        fetch('/api/inspections').then(r => r.ok ? r.json() : []).catch(() => []),
        fetch('/api/sync-logs').then(r => r.ok ? r.json() : []).catch(() => []),
        fetch('/api/sync-status').then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/platforms').then(r => r.ok ? r.json() : { platforms: [] }).catch(() => ({ platforms: [] })),
        authUser.role === 'admin' ? fetch('/api/users').then(r => r.ok ? r.json() : []).catch(() => []) : Promise.resolve([]),
      ]);

      if (Array.isArray(bmus) && bmus.length) {
        setBmuData(bmus.map((bmu) => ({
          id: bmu._id || bmu.odkId,
          name: bmu.name,
          location: bmu.location || bmu.rawData?.location || bmu.rawData?.village || '',
          lat: Number(bmu.lat) || 0,
          lng: Number(bmu.lng) || 0,
          members: Number(bmu.members) || 0,
          women: Number(bmu.women) || 0,
          youth: Number(bmu.youth) || 0,
          production: Number(bmu.production) || 0,
          lastInspection: bmu.lastInspection ? new Date(bmu.lastInspection).toISOString().slice(0, 10) : 'Not recorded',
          riskRating: bmu.riskRating || 'Medium',
        })));
      }
      if (Array.isArray(cooperatives)) {
        setCooperativeData(cooperatives.map((item) => ({
          ...item,
          location: item.location || item.rawData?.location || item.rawData?.village || '',
        })));
      }
      if (Array.isArray(inspections)) {
        setInspectionData(inspections.map((item) => ({
          ...item,
          location: item.location || item.rawData?.location || item.rawData?.village || '',
        })));
      }
      if (Array.isArray(logs)) setSyncLogs(logs);
      if (status) setSyncStatus(status);
      if (Array.isArray(platformList.platforms)) setPlatforms(platformList.platforms);
      if (Array.isArray(users)) setManagedUsers(users);
    };
    loadData();
  }, [authUser]);

  // ODK Sync Functions
  const testOdkConnection = async () => {
    try {
      const platform = platforms.find((item) => item.id === selectedPlatform);
      const response = await fetch(`/api/test-data-platform/${selectedPlatform}`, { method: 'POST' });
      const data = await readApiResponse(response);
      setSyncStatus({
        success: data.success,
        message: data.success ? `${platform?.label || 'Platform'} connection successful` : data.error || data.message,
        error: data.error,
      });
      return data.success;
    } catch (error) {
      setSyncStatus({ success: false, error: error.message || 'Cannot reach the backend server' });
      return false;
    }
  };

  const syncOdkData = async () => {
    setIsSyncing(true);
    try {
      const response = await fetch(`/api/sync-platform/${selectedPlatform}`, { method: 'POST' });
      const data = await readApiResponse(response);
      setSyncStatus(data);
      await fetchSyncLogs();
    } catch (error) {
      setSyncStatus({ success: false, error: error.message });
    } finally {
      setIsSyncing(false);
    }
  };

  const syncAllPlatforms = async () => {
    setIsSyncing(true);
    try {
      const response = await fetch('/api/sync-all-platforms', { method: 'POST' });
      const data = await readApiResponse(response);
      setSyncStatus({
        success: data.success,
        message: `${data.configuredCount} configured platform(s) checked; ${data.unconfiguredCount} need setup.`,
        platformResults: data.results,
      });
      await fetchSyncLogs();
    } catch (error) {
      setSyncStatus({ success: false, error: error.message });
    } finally {
      setIsSyncing(false);
    }
  };

  const submitCollectionRecord = async (event) => {
    event.preventDefault();
    setIsSubmittingRecord(true);
    setCollectionMessage(null);
    const fields = Object.fromEntries(
      Object.entries(collectionForm)
        .filter(([, value]) => value !== '')
        .map(([key, value]) => {
          const field = collectionFormFields[collectionType].find((item) => item.key === key);
          return [key, field?.type === 'number' ? Number(value) : value];
        })
    );

    try {
      const response = await fetch('/api/collection-records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: collectionType, fields }),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not save this record');
      setCollectionRecords((records) => [result.record, ...records]);
      setCollectionMessage({ success: true, text: 'Record saved on this team server.' });
      setCollectionForm({});
      setLocationCaptureMessage('');
    } catch (error) {
      setCollectionMessage({ success: false, text: error.message });
    } finally {
      setIsSubmittingRecord(false);
    }
  };

  const captureGpsPoint = useCallback(() => {
    if (!window.isSecureContext) {
      setLocationCaptureMessage('GPS requires a secure HTTPS address on your phone. Open the HTTPS app link and try again.');
      return;
    }
    if (!navigator.geolocation) {
      setLocationCaptureMessage('GPS location is not available in this browser or device.');
      return;
    }

    setIsCapturingLocation(true);
    setLocationCaptureMessage('Requesting this device’s GPS location…');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setCollectionForm((form) => ({
          ...form,
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
        }));
        setLocationCaptureMessage(`GPS point captured (accuracy ±${Math.round(coords.accuracy)} m).`);
        setIsCapturingLocation(false);
      },
      (error) => {
        const messages = {
          1: 'Location permission was denied. Allow location access in your browser and try again.',
          2: 'Your current location could not be determined. Check device GPS/location settings and try again.',
          3: 'Location request timed out. Try again when GPS reception is available.',
        };
        setLocationCaptureMessage(messages[error.code] || 'Could not capture your GPS point. Try again.');
        setIsCapturingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    if (!authUser || activePage !== 'collect' || collectionForm.latitude || collectionForm.longitude) return;
    captureGpsPoint();
  }, [activePage, authUser, captureGpsPoint, collectionForm.latitude, collectionForm.longitude]);

  const saveCollectionPreference = async (event) => {
    event.preventDefault();
    setIsSavingCollectionPreference(true);
    setPreferenceMessage(null);
    try {
      const response = await fetch('/api/collection-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredCollectionTool: draftPreferredCollectionTool }),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not save collection preference');
      setPreferredCollectionTool(result.preferredCollectionTool);
      setDraftPreferredCollectionTool(result.preferredCollectionTool);
      setPreferenceMessage({ success: true, text: 'Team collection preference saved.' });
    } catch (error) {
      setPreferenceMessage({ success: false, text: error.message });
    } finally {
      setIsSavingCollectionPreference(false);
    }
  };

  const addCollectionSite = async (event) => {
    event.preventDefault();
    setIsSavingSiteDirectory(true);
    setSiteDirectoryMessage(null);
    try {
      const response = await fetch('/api/collection-sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(siteDirectoryForm),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not add this site');
      setCollectionSites((sites) => [...sites, result.site].sort((a, b) => a.name.localeCompare(b.name)));
      setSiteDirectoryForm({ name: '', location: '', latitude: '', longitude: '' });
      setSiteDirectoryMessage({ success: true, text: 'Site added to the shared register.' });
    } catch (error) {
      setSiteDirectoryMessage({ success: false, text: error.message });
    } finally {
      setIsSavingSiteDirectory(false);
    }
  };

  const removeCollectionSite = async (site) => {
    if (!window.confirm(`Remove ${site.name} from the shared site register?`)) return;
    setRemovingSiteId(site.id);
    setSiteDirectoryMessage(null);
    try {
      const response = await fetch(`/api/collection-sites/${site.id}`, { method: 'DELETE' });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not remove this site');
      setCollectionSites((sites) => sites.filter((item) => item.id !== site.id));
      setSiteDirectoryMessage({ success: true, text: 'Site removed from the shared register.' });
    } catch (error) {
      setSiteDirectoryMessage({ success: false, text: error.message });
    } finally {
      setRemovingSiteId('');
    }
  };

  const handleCsvFileChange = (event) => {
    const file = event.target.files?.[0];
    setCsvImportMessage(null);
    setCsvImportFile(null);
    setCsvImportHeaders([]);
    setCsvImportPreviewRows([]);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setCsvImportMessage({ success: false, text: 'Choose a CSV file.' });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setCsvImportMessage({ success: false, text: 'CSV files must be 8 MB or smaller.' });
      return;
    }

    Papa.parse(file, {
      header: true,
      skipEmptyLines: 'greedy',
      delimiter: '',
      preview: 5,
      complete: (result) => {
        if (result.errors.length) {
          setCsvImportMessage({ success: false, text: `Could not read the CSV: ${result.errors[0].message}` });
          return;
        }
        const headers = result.meta.fields || [];
        if (!headers.length) {
          setCsvImportMessage({ success: false, text: 'The CSV must include a header row.' });
          return;
        }
        setCsvImportFile(file);
        setCsvImportHeaders(headers);
        setCsvImportPreviewRows(result.data);
        setCsvImportMapping(createCsvColumnMapping(headers, csvImportType));
      },
      error: (error) => setCsvImportMessage({ success: false, text: `Could not read the CSV: ${error.message}` }),
    });
  };

  const handleCsvImportTypeChange = (event) => {
    const type = event.target.value;
    setCsvImportType(type);
    setCsvImportMapping(createCsvColumnMapping(csvImportHeaders, type));
  };

  const importCsvRecords = async () => {
    if (!csvImportFile) {
      setCsvImportMessage({ success: false, text: 'Choose a CSV file first.' });
      return;
    }
    if (!csvImportMapping.submittedAt) {
      setCsvImportMessage({ success: false, text: 'Map a submission date/time column before importing.' });
      return;
    }
    setIsImportingCsv(true);
    setCsvImportMessage(null);
    try {
      const response = await fetch('/api/collection-records/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csv: await csvImportFile.text(),
          type: csvImportType,
          mapping: csvImportMapping,
        }),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not import this CSV');
      setCsvImportMessage({
        success: true,
        text: `Import complete: ${result.inserted} added, ${result.updated} updated.`,
      });
      try {
        await refreshCollectionRecords();
      } catch (error) {
        setCsvImportMessage({
          success: true,
          text: `Import completed, but the records list could not refresh: ${error.message}`,
        });
      }
    } catch (error) {
      setCsvImportMessage({ success: false, text: error.message });
    } finally {
      setIsImportingCsv(false);
    }
  };

  const downloadCollectionRecords = () => {
    if (!collectionRecords.length) return;
    const fieldKeys = [...new Set(collectionRecords.flatMap((record) => Object.keys(record.fields || {})))];
    const headers = ['Submitted at', 'Record type', 'Enumerator', ...fieldKeys];
    const rows = collectionRecords.map((record) => [
      record.submittedAt,
      record.type,
      record.enumerator,
      ...fieldKeys.map((key) => record.fields?.[key] ?? ''),
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'siaya-fisheries-field-data.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const fetchSyncLogs = async () => {
    try {
      const response = await fetch('/api/sync-logs');
      const data = await response.json();
      setSyncLogs(data);
    } catch (error) {
      console.error('Error fetching sync logs:', error);
    }
  };

  const handleSort = (column) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  const downloadReport = (report) => {
    const reportRecords = collectionRecords.filter((record) => {
      const submittedAt = new Date(record.submittedAt);
      if (Number.isNaN(submittedAt.getTime())) return false;
      return report.period === 'year'
        ? String(submittedAt.getFullYear()) === report.date
        : getMonthKey(submittedAt) === selectedReportMonth;
    });
    const commonFields = new Set(['siteName', 'name', 'location', 'latitude', 'longitude']);
    const additionalFieldKeys = [...new Set(reportRecords.flatMap((record) => Object.keys(record.fields || {})))]
      .filter((key) => !commonFields.has(key));
    const headers = [
      'Submitted at',
      'Record type',
      'Enumerator',
      'Site / cooperative',
      'Village / location',
      'Latitude',
      'Longitude',
      ...additionalFieldKeys,
    ];
    const rows = [
      ['Siaya Fisheries Field Data Export', report.title],
      ['Period', report.date],
      ['Records included', reportRecords.length],
      [],
      headers,
      ...reportRecords.map((record) => [
        record.submittedAt,
        record.type,
        record.enumerator,
        record.fields?.siteName || record.fields?.name || '',
        record.fields?.location || '',
        record.fields?.latitude ?? '',
        record.fields?.longitude ?? '',
        ...additionalFieldKeys.map((key) => record.fields?.[key] ?? ''),
      ]),
    ];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    const reportSlug = report.title.toLowerCase().replaceAll(' ', '-');
    const periodSlug = report.date.toLowerCase().replaceAll(' ', '-');
    link.download = `${reportSlug}-${periodSlug}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const sortedBmuData = [...bmuData].sort((a, b) => {
    let aVal = a[sortColumn];
    let bVal = b[sortColumn];
    if (typeof aVal === 'string') aVal = aVal.toLowerCase();
    if (typeof bVal === 'string') bVal = bVal.toLowerCase();
    if (sortDirection === 'asc') return aVal > bVal ? 1 : -1;
    return aVal < bVal ? 1 : -1;
  });

  const collectedBmus = collectionRecords
    .filter((record) => record.type === 'bmu')
    .map((record) => ({
      id: record.id,
      name: record.fields.siteName,
      lat: Number(record.fields.latitude) || 0,
      lng: Number(record.fields.longitude) || 0,
      members: Number(record.fields.members) || 0,
      women: Number(record.fields.women) || 0,
      youth: Number(record.fields.youth) || 0,
      production: Number(record.fields.production) || 0,
      riskRating: record.fields.riskRating || 'Not rated',
      lastInspection: 'Not recorded',
    }));
  const bmusByName = new Map();
  [...bmuData, ...collectedBmus].filter((bmu) => typeof bmu.name === 'string' && bmu.name.trim()).forEach((bmu) => {
    bmusByName.set(bmu.name.trim().toLowerCase(), bmu);
  });
  const dashboardBmus = [...bmusByName.values()];
  const cooperativeNameSuggestions = getUniqueOptions([
    ...cooperativeData.map((cooperative) => cooperative.name),
    ...collectionRecords
      .filter((record) => record.type === 'cooperative')
      .map((record) => record.fields.name),
  ]);
  const villageSuggestions = getUniqueOptions([
    ...collectionSites.map((site) => site.location),
    ...bmuData.map((bmu) => bmu.location),
    ...inspectionData.map((inspection) => inspection.location),
    ...cooperativeData.map((cooperative) => cooperative.location),
    ...collectionRecords.map((record) => record.fields.location),
  ]);
  const cooperativeRecords = [
    ...cooperativeData.map((item) => ({ name: item.name, members: Number(item.members) || 0, production: Number(item.production) || 0 })),
    ...collectionRecords.filter((record) => record.type === 'cooperative').map((record) => ({
      name: record.fields.name,
      members: Number(record.fields.members) || 0,
      production: Number(record.fields.production) || 0,
    })),
  ];
  const cooperativesByName = new Map();
  cooperativeRecords.filter((cooperative) => typeof cooperative.name === 'string' && cooperative.name.trim())
    .forEach((cooperative) => cooperativesByName.set(cooperative.name.trim().toLowerCase(), cooperative));
  const dashboardCooperatives = [...cooperativesByName.values()];
  const dashboardInspections = [
    ...inspectionData.map((item) => ({ site: item.site, status: item.status, date: item.date })),
    ...collectionRecords.filter((record) => record.type === 'inspection').map((record) => ({
      site: record.fields.siteName,
      status: record.fields.status || 'Not assessed',
      date: record.fields.date || record.submittedAt,
    })),
  ];
  const totalMembers = dashboardBmus.reduce((sum, bmu) => sum + bmu.members, 0);
  const totalWomen = dashboardBmus.reduce((sum, bmu) => sum + bmu.women, 0);
  const totalProduction = dashboardBmus.reduce((sum, bmu) => sum + bmu.production, 0);
  const womenParticipation = totalMembers ? Math.round((totalWomen / totalMembers) * 100) : 0;
  const gpsVerifiedCount = dashboardBmus.filter((bmu) => bmu.lat !== 0 && bmu.lng !== 0).length;
  const inspectionsNeedingAttention = dashboardInspections.filter((inspection) => /failed|follow.?up|pending|needs/i.test(inspection.status || '')).length;
  const highRiskBmus = dashboardBmus.filter((bmu) => bmu.riskRating === 'High');
  const sortedProduction = [...dashboardBmus].sort((a, b) => b.production - a.production);
  const maxProduction = Math.max(...sortedProduction.map((bmu) => bmu.production), 1);
  const latestSubmission = collectionRecords[0]?.submittedAt;
  const [selectedYear, selectedMonth] = selectedReportMonth.split('-').map(Number);
  const reportMonthDate = new Date(selectedYear, selectedMonth - 1, 1);
  const reportMonth = getMonthLabel(reportMonthDate);
  const reportYear = String(selectedYear);
  const reportYears = Array.from(
    { length: reportDate.getFullYear() - 2010 + 1 },
    (_, index) => reportDate.getFullYear() - index
  );

  if (!authChecked) {
    return <main className="auth-loading">Checking your sign-in…</main>;
  }
  if (!authUser) {
    return <LoginPage setupRequired={authSetupRequired} setupError={authSetupError} onLogin={signIn} />;
  }

  return (
    <div className="app-shell" style={{ display: 'flex', minHeight: '100vh', background: '#f8fafc', fontFamily: 'Arial, sans-serif' }}>
      {/* Sidebar Navigation */}
      <aside className="app-sidebar" style={{
        width: sidebarOpen ? '280px' : '80px',
        background: 'linear-gradient(180deg, #123047 0%, #0f4c5c 100%)',
        color: 'white',
        padding: '20px 0',
        transition: 'width 0.3s ease',
        position: 'fixed',
        height: '100vh',
        overflow: 'auto',
        zIndex: 1000,
      }}>
        <nav style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
          {menuItems.filter((item) => {
            if (authUser.role === 'collector') return item.id === 'collect';
            if (authUser.role === 'executive') return item.id === 'dashboard';
            return true;
          }).map((item) => (
            <button
              key={item.id}
              onClick={() => setActivePage(item.id)}
              style={{
                background: activePage === item.id ? 'rgba(255,255,255,0.25)' : 'transparent',
                color: 'white',
                border: 'none',
                padding: '15px 20px',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '0.95em',
                transition: 'all 0.3s ease',
                borderLeft: activePage === item.id ? '4px solid white' : '4px solid transparent',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
              title={!sidebarOpen ? item.label : ''}
            >
              <span style={{ fontSize: '1.2em', minWidth: '25px', textAlign: 'center' }}>{item.icon}</span>
              {sidebarOpen && <span>{item.label.split(' ').slice(1).join(' ')}</span>}
            </button>
          ))}
        </nav>

        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          style={{
            background: 'rgba(255,255,255,0.1)',
            color: 'white',
            border: 'none',
            padding: '15px',
            cursor: 'pointer',
            margin: '20px',
            borderRadius: '8px',
            width: 'calc(100% - 40px)',
            fontSize: '1em',
          }}
        >
          {sidebarOpen ? '◀' : '▶'}
        </button>
      </aside>

      {/* Main Content */}
      <main className="app-main" style={{
        marginLeft: sidebarOpen ? '280px' : '80px',
        flex: 1,
        padding: '30px',
        transition: 'margin-left 0.3s ease',
        overflowY: 'auto',
      }}>
        {/* Header */}
      <header className="app-topbar">
        <div className="app-brand-lockup">
          <img className="app-brand-logo" src="/siaya-county-logo-cropped.png" alt="Siaya County Government logo" />
          <div>
            <p className="app-brand-kicker">SIAYA COUNTY · DEPARTMENT OF FISHERIES</p>
            <h1 className="app-brand-title">Fish Monitoring App</h1>
          </div>
          </div>
        <div className="app-topbar-actions">
          <div className="app-user-summary">
            <strong>{authUser.username}</strong>
            <span>{authUser.role}</span>
          </div>
          <button className="app-sign-out" onClick={signOut}>Sign out</button>
          </div>
      </header>
      {authError && <p className="app-auth-error" role="alert">{authError}</p>}

        {activePage === 'collect' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,420px),1fr))', gap: '20px' }}>
            <section style={{ background: 'white', padding: '22px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
              <h2>Field Data Collection</h2>
              <p style={{ margin: '8px 0 18px', color: '#475569' }}>
                Use the same form regardless of the team&apos;s preferred tool. Submissions are saved on this computer and shared with teammates connected to this server.
              </p>
              <p style={{ margin: '0 0 14px', color: '#334155' }}>
                Team preferred tool: <strong>{collectionToolOptions.find((tool) => tool.id === preferredCollectionTool)?.label || 'Built-in Team Collection'}</strong>. This is a preference only; submissions stay on this team server.
              </p>
              <div style={{ marginBottom: '18px', padding: '12px', borderRadius: '8px', background: '#eff6ff', color: '#1e3a8a' }}>
                <strong>Share with your team:</strong> Keep this app running, find this computer's IPv4 address with <code>ipconfig</code>, then have teammates on the same Wi-Fi open <code>http://YOUR-IP:5173</code> on their phones or computers.
              </div>
              <form onSubmit={submitCollectionRecord}>
                <label className="collection-record-type-label">
                  Record type
                  <select
                    className="collection-record-type-select"
                    value={collectionType}
                    onChange={(event) => {
                      setCollectionType(event.target.value);
                      setCollectionForm({});
                      setLocationCaptureMessage('');
                    }}
                  >
                    <option value="bmu">BMU / Landing site</option>
                    <option value="inspection">Site inspection</option>
                    <option value="cooperative">Cooperative</option>
                  </select>
                  <span className="collection-record-type-help">
                    Choose the record category. The fields below update to match it.
                  </span>
                </label>
                <p style={{ margin: '0 0 14px', color: '#475569' }}>Enumerator account: <strong>{authUser.username}</strong></p>
                <p style={{ margin: '0 0 14px', color: '#475569' }}>
                  Select the registered BMU/landing site and its village. GPS is captured from this device to map the place you are visiting.
                </p>
                {collectionType !== 'cooperative' && collectionSites.length === 0 && (
                  <p role="alert" style={{ margin: '0 0 14px', padding: '11px', borderRadius: '7px', background: '#fff7ed', color: '#9a3412' }}>
                    No BMU/landing sites are registered yet. {authUser.role === 'admin' ? (
                      <button type="button" onClick={() => setActivePage('settings')} style={{ border: 0, background: 'none', color: 'inherit', font: 'inherit', fontWeight: '700', textDecoration: 'underline', cursor: 'pointer' }}>Add the approved list in Settings</button>
                    ) : 'Ask your administrator to add the approved site list in Settings.'}
                  </p>
                )}
                <div style={{ marginBottom: '16px' }}>
                  <button
                    type="button"
                    onClick={captureGpsPoint}
                    disabled={isCapturingLocation}
                    style={{ padding: '10px 14px', border: '1px solid #0f766e', borderRadius: '7px', background: isCapturingLocation ? '#ccfbf1' : '#f0fdfa', color: '#115e59', fontWeight: '700', cursor: isCapturingLocation ? 'wait' : 'pointer' }}
                  >
                    {isCapturingLocation ? 'Getting GPS point…' : 'Capture GPS point'}
                  </button>
                  <span role="status" aria-live="polite" style={{ display: 'block', marginTop: '6px', color: !locationCaptureMessage ? '#475569' : locationCaptureMessage.startsWith('GPS point captured') ? '#166534' : '#991b1b', fontSize: '0.9rem' }}>
                    {locationCaptureMessage || 'GPS is requested when this form opens. Allow location access when your phone or tablet prompts. HTTPS is required; the HTTP LAN address does not support GPS.'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: '12px' }}>
                  {collectionFormFields[collectionType].map((field) => {
                    const isSiteField = field.key === 'siteName' && collectionType !== 'cooperative';
                    const isVillageField = field.key === 'location' && collectionType !== 'cooperative';
                    const availableSites = collectionSites.filter((site) => (
                      !collectionForm.location
                      || site.location.toLocaleLowerCase() === collectionForm.location.toLocaleLowerCase()
                    ));
                    const locationOptions = getUniqueOptions(collectionSites.map((site) => site.location));
                    const suggestions = collectionType === 'cooperative' && field.key === 'location'
                      ? villageSuggestions
                      : collectionType === 'cooperative' && field.key === 'name'
                        ? cooperativeNameSuggestions
                        : [];
                    const suggestionListId = `collection-${collectionType}-${field.key}-suggestions`;
                    return (
                      <label key={field.key} style={{ display: 'block', marginBottom: '4px', fontWeight: '600' }}>
                        {field.label}{field.required ? ' *' : ''}
                        {isSiteField ? (
                          <select
                            required={field.required}
                            value={collectionForm.siteName || ''}
                            onChange={(event) => {
                              const site = collectionSites.find((item) => item.name === event.target.value);
                              setCollectionForm((form) => {
                                if (!site) return { ...form, siteName: '', location: '' };
                                const nextForm = { ...form, siteName: site.name, location: site.location };
                                if ((!form.latitude || !form.longitude) && site.latitude !== undefined && site.longitude !== undefined) {
                                  nextForm.latitude = String(site.latitude);
                                  nextForm.longitude = String(site.longitude);
                                }
                                return nextForm;
                              });
                            }}
                            style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px', background: 'white' }}
                          >
                            <option value="">Select BMU / landing site</option>
                            {availableSites.map((site) => <option key={site.id} value={site.name}>{site.name} — {site.location}</option>)}
                          </select>
                        ) : isVillageField ? (
                          <select
                            required={field.required}
                            value={collectionForm.location || ''}
                            onChange={(event) => {
                              const location = event.target.value;
                              setCollectionForm((form) => ({
                                ...form,
                                location,
                                siteName: collectionSites.some((site) => site.name === form.siteName && site.location === location)
                                  ? form.siteName
                                  : '',
                              }));
                            }}
                            style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px', background: 'white' }}
                          >
                            <option value="">Select village / location</option>
                            {locationOptions.map((location) => <option key={location} value={location}>{location}</option>)}
                          </select>
                        ) : field.type === 'textarea' ? (
                        <textarea
                          required={field.required}
                          maxLength="4000"
                          value={collectionForm[field.key] || ''}
                          onChange={(event) => setCollectionForm((form) => ({ ...form, [field.key]: event.target.value }))}
                          rows="3"
                          style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px', font: 'inherit' }}
                        />
                        ) : field.type === 'select' ? (
                        <select
                          value={collectionForm[field.key] || ''}
                          onChange={(event) => setCollectionForm((form) => ({ ...form, [field.key]: event.target.value }))}
                          style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px', background: 'white' }}
                        >
                          <option value="">Select</option>
                          {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                        ) : (
                        <input
                          required={field.required}
                          type={field.type || 'text'}
                          list={suggestions.length ? suggestionListId : undefined}
                          step={field.type === 'number' ? 'any' : undefined}
                          min={field.key === 'latitude' ? '-90' : field.key === 'longitude' ? '-180' : undefined}
                          max={field.key === 'latitude' ? '90' : field.key === 'longitude' ? '180' : undefined}
                          value={collectionForm[field.key] || ''}
                          onChange={(event) => setCollectionForm((form) => ({ ...form, [field.key]: event.target.value }))}
                          style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px' }}
                        />
                        )}
                        {suggestions.length > 0 && (
                          <datalist id={suggestionListId}>
                            {suggestions.map((option) => <option key={option} value={option} />)}
                          </datalist>
                        )}
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingRecord}
                  style={{ width: '100%', marginTop: '18px', padding: '13px', border: 'none', borderRadius: '8px', background: isSubmittingRecord ? '#94a3b8' : '#16a34a', color: 'white', fontWeight: '700', fontSize: '1em', cursor: isSubmittingRecord ? 'wait' : 'pointer' }}
                >
                  {isSubmittingRecord ? 'Saving…' : 'Save field record'}
                </button>
              </form>
              {collectionMessage && (
                <p role="status" style={{ marginTop: '14px', color: collectionMessage.success ? '#166534' : '#991b1b', background: collectionMessage.success ? '#dcfce7' : '#fee2e2', padding: '12px', borderRadius: '7px' }}>
                  {collectionMessage.text}
                </p>
              )}
            </section>

            <section style={{ background: 'white', padding: '22px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)', minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h2>Team Submissions</h2>
                  <p style={{ marginTop: '5px', color: '#64748b' }}>{collectionRecords.length} record{collectionRecords.length === 1 ? '' : 's'} saved</p>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => refreshCollectionRecords().catch((error) => setCollectionMessage({ success: false, text: error.message }))}
                    style={{ padding: '10px 14px', border: '1px solid #cbd5e1', borderRadius: '7px', background: 'white', color: '#334155', fontWeight: '600', cursor: 'pointer' }}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={downloadCollectionRecords}
                    disabled={!collectionRecords.length}
                    style={{ padding: '10px 14px', border: 'none', borderRadius: '7px', background: collectionRecords.length ? '#2563eb' : '#94a3b8', color: 'white', fontWeight: '600', cursor: collectionRecords.length ? 'pointer' : 'not-allowed' }}
                  >
                    Download CSV
                  </button>
                </div>
              </div>
              <div style={{ marginTop: '16px', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', background: '#f1f5f9' }}>
                      <th style={{ padding: '10px' }}>Date</th>
                      <th style={{ padding: '10px' }}>Type / Site</th>
                      <th style={{ padding: '10px' }}>Enumerator</th>
                      <th style={{ padding: '10px' }}>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collectionRecords.slice(0, 30).map((record) => (
                      <tr key={record.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{new Date(record.submittedAt).toLocaleString()}</td>
                        <td style={{ padding: '10px' }}>
                          <strong>{record.type}</strong><br />
                          {record.fields.siteName || record.fields.name}
                        </td>
                        <td style={{ padding: '10px' }}>{record.enumerator}</td>
                        <td style={{ padding: '10px' }}>{record.fields.status || record.fields.production || record.fields.riskRating || '—'}</td>
                      </tr>
                    ))}
                    {!collectionRecords.length && (
                      <tr><td colSpan="4" style={{ padding: '22px', textAlign: 'center', color: '#64748b' }}>No submissions yet. Save your first field record.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {collectionRecords.length > 30 && <p style={{ marginTop: '10px', color: '#64748b' }}>Showing the 30 newest submissions. Download CSV for all records.</p>}
            </section>
          </div>
        )}

        {/* Dashboard Page */}
        {activePage === 'dashboard' && (
          <div style={{ display: 'grid', gap: '20px' }}>
            <section style={{ padding: '24px', borderRadius: '16px', color: 'white', background: 'linear-gradient(120deg,#0f766e,#1d4ed8)', boxShadow: '0 12px 30px rgba(30,64,175,0.18)' }}>
              <p style={{ margin: '0 0 7px', opacity: 0.85, fontWeight: '700', letterSpacing: '0.08em', textTransform: 'uppercase' }}>County overview</p>
              <h2 style={{ margin: '0 0 8px', fontSize: '1.7rem' }}>Fisheries performance at a glance</h2>
              <p style={{ margin: 0, opacity: 0.9 }}>
                {collectionRecords.length} field submission{collectionRecords.length === 1 ? '' : 's'} received
                {latestSubmission ? ` · Latest update ${new Date(latestSubmission).toLocaleString()}` : ' · Waiting for the first field submission'}
              </p>
            </section>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,190px),1fr))', gap: '14px' }}>
              {[
                { title: 'BMUs reporting', value: dashboardBmus.length, detail: 'Distinct BMU / landing-site records', color: '#0f766e' },
                { title: 'Cooperatives recorded', value: dashboardCooperatives.length, detail: 'Cooperative submissions and synced records', color: '#2563eb' },
                { title: 'BMU members reported', value: totalMembers.toLocaleString(), detail: `${totalWomen.toLocaleString()} women (${womenParticipation}%)`, color: '#9333ea' },
                { title: 'Monthly production', value: `${totalProduction.toLocaleString()} t`, detail: 'Reported across BMUs', color: '#ea580c' },
                { title: 'Inspections recorded', value: dashboardInspections.length, detail: `${inspectionsNeedingAttention} needing attention`, color: '#2563eb' },
                { title: 'High-risk BMUs', value: highRiskBmus.length, detail: 'From recorded risk ratings', color: '#dc2626' },
              ].map((metric) => (
                <article key={metric.title} style={{ background: 'white', padding: '18px', borderRadius: '12px', borderTop: `4px solid ${metric.color}`, boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.9rem', fontWeight: '600' }}>{metric.title}</p>
                  <p style={{ margin: '10px 0 5px', color: '#0f172a', fontSize: '1.8rem', fontWeight: '800' }}>{metric.value}</p>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.82rem' }}>{metric.detail}</p>
                </article>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,330px),1fr))', gap: '18px' }}>
              <section style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
                <h3 style={{ margin: '0 0 18px', color: '#0f172a' }}>Reporting coverage</h3>
                <div style={{ marginBottom: '18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '7px', color: '#334155' }}>
                    <span>BMUs with GPS coordinates</span><strong>{dashboardBmus.length ? Math.round((gpsVerifiedCount / dashboardBmus.length) * 100) : 0}%</strong>
                  </div>
                  <div style={{ height: '10px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${dashboardBmus.length ? (gpsVerifiedCount / dashboardBmus.length) * 100 : 0}%`, background: '#0f766e' }} />
                  </div>
                  <small style={{ color: '#64748b' }}>{gpsVerifiedCount} of {dashboardBmus.length} recorded BMUs</small>
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '7px', color: '#334155' }}>
                    <span>Women among BMU members</span><strong>{womenParticipation}%</strong>
                  </div>
                  <div style={{ height: '10px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${Math.min(womenParticipation, 100)}%`, background: '#9333ea' }} />
                  </div>
                  <small style={{ color: '#64748b' }}>{totalWomen.toLocaleString()} of {totalMembers.toLocaleString()} reported members</small>
                </div>
              </section>

              <section style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
                <h3 style={{ margin: '0 0 14px', color: '#0f172a' }}>Production by BMU</h3>
                {sortedProduction.length ? sortedProduction.slice(0, 6).map((bmu) => (
                  <div key={bmu.id || bmu.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px,130px) 1fr auto', alignItems: 'center', gap: '10px', marginTop: '13px' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#334155' }}>{bmu.name}</span>
                    <div style={{ height: '12px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${Math.min(100, (bmu.production / maxProduction) * 100)}%`, background: bmu.riskRating === 'High' ? '#dc2626' : '#2563eb' }} />
                    </div>
                    <strong style={{ color: '#0f172a' }}>{bmu.production} t</strong>
                  </div>
                )) : <p style={{ margin: 0, color: '#64748b' }}>No production records yet. Submit BMU data to populate this chart.</p>}
              </section>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,330px),1fr))', gap: '18px' }}>
              <section style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
                <h3 style={{ margin: '0 0 14px', color: '#0f172a' }}>Priority attention</h3>
                {highRiskBmus.length || inspectionsNeedingAttention ? (
                  <ul style={{ margin: 0, paddingLeft: '20px', color: '#9a3412' }}>
                    {highRiskBmus.map((bmu) => <li key={bmu.id || bmu.name} style={{ marginBottom: '7px' }}>{bmu.name}: high risk rating</li>)}
                    {dashboardInspections.filter((inspection) => /failed|follow.?up|pending|needs/i.test(inspection.status || '')).slice(0, 8).map((inspection, index) => (
                      <li key={`${inspection.site}-${index}`} style={{ marginBottom: '7px' }}>{inspection.site || 'Site'}: {inspection.status}</li>
                    ))}
                  </ul>
                ) : <p style={{ margin: 0, color: '#64748b' }}>No outstanding risk or inspection alerts in the available records.</p>}
              </section>
              <section style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 16px rgba(15,23,42,0.06)' }}>
                <h3 style={{ margin: '0 0 14px', color: '#0f172a' }}>Data quality snapshot</h3>
                <p style={{ margin: '0 0 10px', color: '#334155' }}>Inspections needing attention: <strong>{inspectionsNeedingAttention}</strong></p>
                <p style={{ margin: '0 0 10px', color: '#334155' }}>Records visible to this account: <strong>{collectionRecords.length.toLocaleString()}</strong></p>
                <p style={{ margin: 0, color: '#64748b', fontSize: '0.9rem' }}>
                  {latestSubmission ? `Last field update: ${new Date(latestSubmission).toLocaleString()}` : 'No field submissions received yet.'}
                </p>
              </section>
            </div>
          </div>
        )}

        {/* GIS Monitoring Page */}
        {activePage === 'gis' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>GIS Monitoring Map</h2>
            <div style={{ height: '500px', borderRadius: '12px', overflow: 'hidden', marginTop: '15px' }}>
              <MapContainer center={[0.35, 34.1]} zoom={8} style={{ height: '100%', width: '100%' }}>
                <TileLayer
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution='&copy; OpenStreetMap contributors'
                />
                {dashboardBmus.filter((bmu) => bmu.lat !== 0 && bmu.lng !== 0).map((bmu) => ({
                  name: bmu.name,
                  lat: bmu.lat,
                  lng: bmu.lng,
                  status: bmu.riskRating === 'High' ? 'Inspection Due' : bmu.production >= 50 ? 'High Production' : 'Normal',
                  color: bmu.riskRating === 'High' ? '#ea580c' : bmu.production >= 50 ? '#16a34a' : '#2563eb',
                })).map((site, index) => (
                  <Marker
                    key={index}
                    position={[site.lat, site.lng]}
                    icon={createMarkerIcon(site.color)}
                  >
                    <Popup>
                      <div>
                        <strong>{site.name}</strong>
                        <br />
                        Status: {site.status}
                        <br />
                        <small>Coordinates: {site.lat.toFixed(2)}, {site.lng.toFixed(2)}</small>
                      </div>
                    </Popup>
                  </Marker>
                ))}
              </MapContainer>
            </div>
            {!dashboardBmus.some((bmu) => bmu.lat !== 0 && bmu.lng !== 0) && (
              <p style={{ margin: '12px 0 0', color: '#64748b' }}>No verified BMU coordinates have been submitted yet.</p>
            )}
          </div>
        )}

        {/* Fish Drying Sites Page */}
        {activePage === 'sites' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>🐟 Fish Drying Sites</h2>
            <table style={{ width: '100%', marginTop: '15px', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f0f0f0', borderBottom: '2px solid #e0e0e0' }}>
                  <th style={{ padding: '12px', textAlign: 'left' }}>Site Name</th>
                  <th style={{ padding: '12px', textAlign: 'left' }}>Location</th>
                  <th style={{ padding: '12px', textAlign: 'left' }}>Capacity</th>
                  <th style={{ padding: '12px', textAlign: 'left' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { name: 'Usenge Fish Drying Facility', location: 'Siaya Town', capacity: '50 tons/month', status: 'Operational' },
                  { name: 'Uhanya Drying Yard', location: 'Kanyoza', capacity: '35 tons/month', status: 'Operational' },
                  { name: 'Wichlum Processing Center', location: 'Kisumu Road', capacity: '60 tons/month', status: 'Maintenance' },
                  { name: 'Luanda Kotieno Facility', location: 'Yala', capacity: '45 tons/month', status: 'Operational' },
                ].map((site, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #e0e0e0' }}>
                    <td style={{ padding: '12px' }}><strong>{site.name}</strong></td>
                    <td style={{ padding: '12px' }}>{site.location}</td>
                    <td style={{ padding: '12px' }}>{site.capacity}</td>
                    <td style={{ padding: '12px' }}><span style={{ background: site.status === 'Operational' ? '#c6f6d5' : '#feebc8', padding: '4px 8px', borderRadius: '4px' }}>{site.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Cooperatives Page */}
        {activePage === 'cooperatives' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>👥 Cooperatives Directory</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: '20px', marginTop: '15px' }}>
              {(cooperativeData.length ? cooperativeData.map((coop) => ({
                name: coop.name,
                members: coop.members,
                production: coop.production,
                status: coop.status || 'Active',
              })) : [
                { name: 'Usenge Fish Processors', members: 45, production: 200, status: 'Active' },
                { name: 'Uhanya Women Fish Dryers', members: 55, production: 230, status: 'Active' },
                { name: 'Bondo Fisheries', members: 65, production: 260, status: 'Active' },
                { name: 'Rarieda Fish Traders', members: 75, production: 290, status: 'Active' },
              ]).map((coop, idx) => (
                <div key={idx} style={{ background: '#f8f9fa', padding: '15px', borderRadius: '8px', borderLeft: '4px solid #2563eb' }}>
                  <h4 style={{ marginTop: '0' }}>{coop.name} Cooperative</h4>
                  <p style={{ marginBottom: '8px' }}><strong>Members:</strong> {coop.members}</p>
                  <p style={{ marginBottom: '8px' }}><strong>Production:</strong> {coop.production} tons/month</p>
                  <p style={{ marginBottom: '0' }}><strong>Status:</strong> <span style={{ color: '#16a34a', fontWeight: 'bold' }}>{coop.status}</span></p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* BMUs Page */}
        {activePage === 'bmus' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>⚓ Beach Management Units (BMUs)</h2>
            <div style={{ marginTop: '20px', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.95em' }}>
                <thead>
                  <tr style={{ background: '#f0f0f0', borderBottom: '2px solid #e0e0e0' }}>
                    <th style={{ padding: '12px', textAlign: 'left', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('name')}>BMU Name {sortColumn === 'name' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('lat')}>GPS Coordinates</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('members')}>Members {sortColumn === 'members' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('women')}>Women {sortColumn === 'women' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('youth')}>Youth {sortColumn === 'youth' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('production')}>Current Production {sortColumn === 'production' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('lastInspection')}>Last Inspection {sortColumn === 'lastInspection' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                    <th style={{ padding: '12px', textAlign: 'center', cursor: 'pointer', fontWeight: '600', userSelect: 'none' }} onClick={() => handleSort('riskRating')}>Risk Rating {sortColumn === 'riskRating' && (sortDirection === 'asc' ? '↑' : '↓')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBmuData.map((bmu, idx) => {
                    const riskColors = { 'Low': '#c6f6d5', 'Medium': '#feebc8', 'High': '#fecaca' };
                    const riskTextColors = { 'Low': '#166534', 'Medium': '#7c2d12', 'High': '#7f1d1d' };
                    return (
                      <tr key={idx} style={{ borderBottom: '1px solid #e0e0e0', transition: 'background 0.2s' }} onMouseEnter={(e) => e.currentTarget.style.background = '#f9f9f9'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                        <td style={{ padding: '12px', fontWeight: '500' }}>{bmu.name}</td>
                        <td style={{ padding: '12px', textAlign: 'center', fontSize: '0.9em', color: '#666' }}>{bmu.lat.toFixed(2)}°, {bmu.lng.toFixed(2)}°</td>
                        <td style={{ padding: '12px', textAlign: 'center', fontWeight: '500' }}>{bmu.members}</td>
                        <td style={{ padding: '12px', textAlign: 'center', color: '#16a34a', fontWeight: '600' }}>{bmu.women}</td>
                        <td style={{ padding: '12px', textAlign: 'center', color: '#2563eb', fontWeight: '600' }}>{bmu.youth}</td>
                        <td style={{ padding: '12px', textAlign: 'center', fontWeight: '500' }}>{bmu.production} tons/mo</td>
                        <td style={{ padding: '12px', textAlign: 'center', fontSize: '0.9em' }}>{bmu.lastInspection}</td>
                        <td style={{ padding: '12px', textAlign: 'center' }}><span style={{ background: riskColors[bmu.riskRating], color: riskTextColors[bmu.riskRating], padding: '6px 12px', borderRadius: '6px', fontWeight: '600', fontSize: '0.85em' }}>{bmu.riskRating}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p style={{ marginTop: '15px', color: '#666', fontSize: '0.9em' }}>💡 Click on column headers to sort. Total BMUs: {bmuData.length} | Total Members: {bmuData.reduce((sum, b) => sum + b.members, 0)} | Total Production: {bmuData.reduce((sum, b) => sum + b.production, 0)} tons/month</p>
          </div>
        )}

        {/* Performance Analytics Page */}
        {activePage === 'analytics' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>📈 Performance Analytics</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: '15px', marginTop: '20px' }}>
              <Card title="Total Members" value={bmuData.reduce((sum, bmu) => sum + bmu.members, 0)} color="#2563eb" />
              <Card title="Women Members" value={bmuData.reduce((sum, bmu) => sum + bmu.women, 0)} color="#16a34a" />
              <Card title="Youth Members" value={bmuData.reduce((sum, bmu) => sum + bmu.youth, 0)} color="#9333ea" />
              <Card title="Average Production" value={`${Math.round(bmuData.reduce((sum, bmu) => sum + bmu.production, 0) / (bmuData.length || 1))} tons`} color="#ea580c" />
            </div>
            <div style={{ marginTop: '20px', padding: '20px', background: '#f8fafc', borderRadius: '8px' }}>
              <h3>Production by BMU</h3>
              {bmuData.map((bmu) => (
                <div key={bmu.id || bmu.name} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 70px', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                  <span>{bmu.name}</span>
                  <div style={{ height: '18px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${Math.min(100, bmu.production * 2)}%`, background: bmu.riskRating === 'High' ? '#ea580c' : '#2563eb' }} />
                  </div>
                  <strong>{bmu.production} t</strong>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Inspections Page */}
        {activePage === 'inspections' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>📋 Inspections & Compliance</h2>
            <div style={{ marginTop: '15px' }}>
              {(inspectionData.length ? inspectionData.map((item) => ({
                site: item.site,
                date: item.date ? new Date(item.date).toISOString().slice(0, 10) : 'Not recorded',
                inspector: item.inspector,
                status: item.status,
              })) : [
                { site: 'Usenge BMU', date: '2026-08-10', inspector: 'John Doe', status: 'Passed' },
                { site: 'Uhanya BMU', date: '2026-08-08', inspector: 'Jane Smith', status: 'Passed' },
                { site: 'Wichlum BMU', date: '2026-07-25', inspector: 'Peter Omondi', status: 'Failed - Retesting' },
                { site: 'Luanda Kotieno', date: '2026-08-12', inspector: 'Mary Kipchoge', status: 'Pending' },
              ]).map((inspection, idx) => (
                <div key={idx} style={{ background: '#f8f9fa', padding: '15px', marginBottom: '10px', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h4 style={{ marginTop: '0', marginBottom: '5px' }}>{inspection.site}</h4>
                    <p style={{ marginBottom: '0', color: '#666', fontSize: '0.9em' }}>Inspector: {inspection.inspector} | Date: {inspection.date}</p>
                  </div>
                  <span style={{ background: inspection.status.includes('Passed') ? '#c6f6d5' : inspection.status.includes('Failed') ? '#fecaca' : '#feebc8', color: inspection.status.includes('Passed') ? '#166534' : '#7c2d12', padding: '8px 12px', borderRadius: '6px' }}>
                    {inspection.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Revenue Tracking Page */}
        {activePage === 'revenue' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>💰 Revenue Tracking</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))', gap: '15px', marginTop: '15px' }}>
              <Card title="Total Monthly Revenue" value="KES 7.9M" color="#059669" />
              <Card title="This Month (Aug)" value="KES 2.1M" color="#2563eb" />
              <Card title="Last Month (Jul)" value="KES 1.8M" color="#ea580c" />
              <Card title="Avg Per Cooperative" value="KES 282K" color="#9333ea" />
            </div>
            <div style={{ marginTop: '30px', padding: '20px', background: '#f0fdf4', borderRadius: '8px', borderLeft: '4px solid #059669' }}>
              <h4 style={{ marginTop: '0' }}>Revenue Distribution</h4>
              <p style={{ marginBottom: '8px' }}>Usenge BMU: 28% (KES 2.2M)</p>
              <p style={{ marginBottom: '8px' }}>Uhanya BMU: 22% (KES 1.7M)</p>
              <p style={{ marginBottom: '8px' }}>Wichlum BMU: 31% (KES 2.4M)</p>
              <p style={{ marginBottom: '0' }}>Luanda Kotieno: 19% (KES 1.5M)</p>
            </div>
          </div>
        )}

        {/* Reports Page */}
        {activePage === 'reports' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>📄 Reports & Documents</h2>
            <p style={{ color: '#64748b', margin: '8px 0 15px' }}>Downloads include field submissions from the selected period, with submission date/time, enumerator, location, GPS coordinates, and all collected form fields.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginBottom: '15px' }}>
              <div>
                <label htmlFor="report-month" style={{ display: 'block', marginBottom: '6px', fontWeight: '600' }}>Month</label>
                <select
                  id="report-month"
                  value={String(selectedMonth).padStart(2, '0')}
                  onChange={(event) => setSelectedReportMonth(getMonthKey(new Date(selectedYear, Number(event.target.value) - 1, 1)))}
                  style={{ padding: '10px 12px', minWidth: '150px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white' }}
                >
                  {Array.from({ length: 12 }, (_, index) => {
                    const monthNumber = index + 1;
                    const label = new Date(2020, index, 1).toLocaleDateString('en-KE', { month: 'long' });
                    return (
                      <option
                        key={monthNumber}
                        value={String(monthNumber).padStart(2, '0')}
                        disabled={selectedYear === reportDate.getFullYear() && monthNumber > reportDate.getMonth() + 1}
                      >
                        {label}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="report-year" style={{ display: 'block', marginBottom: '6px', fontWeight: '600' }}>Year</label>
                <select
                  id="report-year"
                  value={selectedYear}
                  onChange={(event) => {
                    const year = Number(event.target.value);
                    const month = year === reportDate.getFullYear()
                      ? Math.min(selectedMonth, reportDate.getMonth() + 1)
                      : selectedMonth;
                    setSelectedReportMonth(getMonthKey(new Date(year, month - 1, 1)));
                  }}
                  style={{ padding: '10px 12px', minWidth: '120px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white' }}
                >
                  {reportYears.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: '20px', marginTop: '15px' }}>
              {[
                { title: 'Monthly Field Data', date: reportMonth, period: 'month', icon: '📋' },
                { title: 'Annual Field Data', date: reportYear, period: 'year', icon: '📈' },
              ].map((report) => (
                <div key={report.period} style={{ background: '#f8f9fa', padding: '20px', borderRadius: '8px', transition: 'all 0.3s', border: '1px solid #e0e0e0' }}>
                  <p style={{ fontSize: '2em', margin: '0 0 10px 0' }}>{report.icon}</p>
                  <h4 style={{ marginTop: '0', marginBottom: '5px' }}>{report.title}</h4>
                  <p style={{ color: '#666', marginBottom: '15px', fontSize: '0.9em' }}>{report.date}</p>
                  <button onClick={() => downloadReport(report)} style={{ background: '#2563eb', color: 'white', border: 'none', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.9em' }}>Download CSV</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Data Sync Page */}
        {activePage === 'datasync' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>🔄 Digital Data Collection Synchronization</h2>

            <div style={{ marginTop: '15px', marginBottom: '20px' }}>
              <label htmlFor="platform-select" style={{ display: 'block', marginBottom: '8px', fontWeight: '600' }}>Data collection platform</label>
              <select
                id="platform-select"
                value={selectedPlatform}
                onChange={(event) => setSelectedPlatform(event.target.value)}
                style={{ width: '100%', maxWidth: '420px', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white' }}
              >
                {platforms.map((platform) => (
                  <option key={platform.id} value={platform.id}>
                    {platform.label} {platform.configured ? '✓ Configured' : '— Not configured'}
                  </option>
                ))}
              </select>
            </div>

            {authUser.role === 'admin' && (
              <section style={{ marginBottom: '22px', padding: '18px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '9px' }}>
                <h3 style={{ marginTop: 0 }}>Import CSV field records</h3>
                <p style={{ color: '#475569', marginTop: 0 }}>
                  Import one record type per file. Match existing records by source ID; unmatched rows are added and need the record name. Files may contain up to 5,000 rows and 8 MB.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '12px', marginBottom: '14px' }}>
                  <label style={{ fontWeight: '600' }}>
                    Record type
                    <select
                      value={csvImportType}
                      onChange={handleCsvImportTypeChange}
                      style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white' }}
                    >
                      <option value="bmu">BMU / landing site</option>
                      <option value="inspection">Inspection</option>
                      <option value="cooperative">Cooperative</option>
                    </select>
                  </label>
                  <label style={{ fontWeight: '600' }}>
                    CSV file
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleCsvFileChange}
                      style={{ display: 'block', width: '100%', marginTop: '6px' }}
                    />
                  </label>
                </div>

                {csvImportFile && (
                  <>
                    <p style={{ margin: '0 0 12px', color: '#334155' }}>
                      <strong>{csvImportFile.name}</strong> — {csvImportHeaders.length} columns detected.
                      {csvImportMapping.externalId
                        ? ' Rows with matching IDs will update existing records.'
                        : ' No ID column is mapped; imported rows will be appended.'}
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '10px', marginBottom: '14px' }}>
                      {[
                        { key: 'externalId', label: 'Source / record ID', optionalLabel: 'Append all rows' },
                        { key: 'submittedAt', label: 'Submission date/time', optionalLabel: 'Choose a date column' },
                        { key: 'enumerator', label: 'Enumerator / collector', optionalLabel: 'Use admin account' },
                      ].map((item) => (
                        <label key={item.key} style={{ fontWeight: '600' }}>
                          {item.label}{item.key === 'submittedAt' ? ' *' : ''}
                          <select
                            value={csvImportMapping[item.key] || ''}
                            onChange={(event) => setCsvImportMapping((current) => ({ ...current, [item.key]: event.target.value }))}
                            style={{ display: 'block', width: '100%', marginTop: '6px', padding: '9px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white' }}
                          >
                            <option value="">{item.optionalLabel}</option>
                            {csvImportHeaders.map((header) => <option key={header} value={header}>{header}</option>)}
                          </select>
                        </label>
                      ))}
                      {collectionFormFields[csvImportType].map((field) => (
                        <label key={field.key} style={{ fontWeight: '600' }}>
                          {field.label}{field.required ? ' (required for new records)' : ''}
                          <select
                            value={csvImportMapping.fields[field.key] || ''}
                            onChange={(event) => setCsvImportMapping((current) => ({
                              ...current,
                              fields: { ...current.fields, [field.key]: event.target.value },
                            }))}
                            style={{ display: 'block', width: '100%', marginTop: '6px', padding: '9px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white' }}
                          >
                            <option value="">Do not import</option>
                            {csvImportHeaders.map((header) => <option key={header} value={header}>{header}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                    <p style={{ margin: '0 0 10px', fontWeight: '600' }}>Preview (first 5 rows)</p>
                    <div style={{ overflowX: 'auto', marginBottom: '14px' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9em' }}>
                        <thead>
                          <tr>
                            {csvImportHeaders.slice(0, 6).map((header) => (
                              <th key={header} style={{ padding: '8px', textAlign: 'left', background: '#e2e8f0', borderBottom: '1px solid #cbd5e1' }}>{header}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {csvImportPreviewRows.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                              {csvImportHeaders.slice(0, 6).map((header) => (
                                <td key={header} style={{ padding: '8px', borderBottom: '1px solid #e2e8f0' }}>{row[header]}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {csvImportHeaders.length > 6 && <p style={{ color: '#64748b', marginBottom: 0 }}>Showing the first 6 of {csvImportHeaders.length} columns.</p>}
                    </div>
                    <button
                      type="button"
                      onClick={importCsvRecords}
                      disabled={isImportingCsv}
                      style={{ padding: '10px 16px', border: 0, borderRadius: '6px', background: isImportingCsv ? '#94a3b8' : '#2563eb', color: 'white', fontWeight: '600', cursor: isImportingCsv ? 'wait' : 'pointer' }}
                    >
                      {isImportingCsv ? 'Importing...' : 'Import CSV'}
                    </button>
                  </>
                )}
                {csvImportMessage && (
                  <p role="status" style={{ margin: '12px 0 0', color: csvImportMessage.success ? '#166534' : '#b91c1c', fontWeight: '600' }}>
                    {csvImportMessage.text}
                  </p>
                )}
              </section>
            )}
            
            <div style={{ marginTop: '20px', padding: '20px', background: '#f0f9ff', borderRadius: '8px', borderLeft: '4px solid #2563eb', marginBottom: '20px' }}>
              <h3 style={{ marginTop: '0' }}>Data Pipeline</h3>
              <div style={{ fontSize: '0.9em', color: '#333' }}>
                <p style={{ margin: '8px 0' }}>📱 <strong>Enumerators</strong> collect data in the field</p>
                <p style={{ margin: '8px 0' }}>↓</p>
                <p style={{ margin: '8px 0' }}>🔗 <strong>ODK, Kobo, SurveyCTO, ONA or Google Sheets</strong> stores submissions</p>
                <p style={{ margin: '8px 0' }}>↓</p>
                <p style={{ margin: '8px 0' }}>💾 <strong>Team server</strong> saves submissions (local file; MongoDB optional)</p>
                <p style={{ margin: '8px 0' }}>↓</p>
                <p style={{ margin: '8px 0' }}>📊 <strong>Dashboard</strong> displays analytics & reports</p>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))', gap: '15px', marginBottom: '20px' }}>
              <button
                onClick={testOdkConnection}
                style={{ background: '#2563eb', color: 'white', border: 'none', padding: '15px', borderRadius: '8px', cursor: 'pointer', fontSize: '1em', fontWeight: '600', transition: 'all 0.3s' }}
              >
                🔗 Test Selected Platform
              </button>
              <button
                onClick={syncOdkData}
                disabled={isSyncing}
                style={{ background: isSyncing ? '#ccc' : '#16a34a', color: 'white', border: 'none', padding: '15px', borderRadius: '8px', cursor: isSyncing ? 'not-allowed' : 'pointer', fontSize: '1em', fontWeight: '600', transition: 'all 0.3s' }}
              >
                {isSyncing ? '⏳ Syncing...' : '🔄 Start Full Sync'}
              </button>
              <button
                onClick={syncAllPlatforms}
                disabled={isSyncing}
                style={{ background: isSyncing ? '#ccc' : '#9333ea', color: 'white', border: 'none', padding: '15px', borderRadius: '8px', cursor: isSyncing ? 'not-allowed' : 'pointer', fontSize: '1em', fontWeight: '600', transition: 'all 0.3s' }}
              >
                🌐 Sync All Platforms
              </button>
              <button
                onClick={fetchSyncLogs}
                style={{ background: '#ea580c', color: 'white', border: 'none', padding: '15px', borderRadius: '8px', cursor: 'pointer', fontSize: '1em', fontWeight: '600', transition: 'all 0.3s' }}
              >
                📋 Refresh Logs
              </button>
            </div>

            {syncStatus && (
              <div style={{
                background: syncStatus.platformResults ? '#eff6ff' : (syncStatus.success === true || syncStatus.status === 'completed') ? '#c6f6d5' : syncStatus.status === 'never_synced' ? '#e0f2fe' : '#fecaca',
                padding: '15px',
                borderRadius: '8px',
                marginBottom: '20px',
                borderLeft: `4px solid ${syncStatus.platformResults ? '#2563eb' : (syncStatus.success === true || syncStatus.status === 'completed') ? '#16a34a' : syncStatus.status === 'never_synced' ? '#2563eb' : '#dc2626'}`
              }}>
                <p style={{ margin: '0 0 8px 0', fontWeight: '600', color: syncStatus.platformResults ? '#1e40af' : (syncStatus.success === true || syncStatus.status === 'completed') ? '#166534' : syncStatus.status === 'never_synced' ? '#1e40af' : '#7f1d1d' }}>
                  {syncStatus.platformResults ? 'Platform check complete' : (syncStatus.success === true || syncStatus.status === 'completed') ? '✓ Sync Successful' : syncStatus.status === 'never_synced' ? 'Sync Status' : '✗ Sync Failed'}
                </p>
                <p style={{ margin: '0 0 8px 0', color: syncStatus.platformResults ? '#1e40af' : (syncStatus.success === true || syncStatus.status === 'completed') ? '#166534' : syncStatus.status === 'never_synced' ? '#1e40af' : '#7f1d1d' }}>
                  {syncStatus.message || syncStatus.error || syncStatus.details}
                </p>
                {typeof syncStatus.recordsImported === 'number' && <p style={{ margin: '0', color: syncStatus.success ? '#166534' : '#7f1d1d' }}>📊 Records Imported: {syncStatus.recordsImported}</p>}
                {syncStatus.platformResults && (
                  <div style={{ marginTop: '10px', display: 'grid', gap: '6px' }}>
                    {syncStatus.platformResults.map((result) => {
                      const needsSetup = result.message === 'Not configured';
                      const color = result.success ? '#166534' : needsSetup ? '#64748b' : '#b91c1c';
                      const text = result.success
                        ? `${result.recordsImported || 0} records imported`
                        : needsSetup
                          ? 'Needs setup — add its connection values to .env'
                          : result.error || result.message;
                      return (
                        <div key={result.provider} style={{ color, display: 'flex', gap: '7px' }}>
                          <span aria-hidden="true">{result.success ? '✓' : needsSetup ? '○' : '✗'}</span>
                          <span><strong>{result.label}:</strong> {text}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <h3>Recent Sync Logs</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.95em' }}>
                <thead>
                  <tr style={{ background: '#f0f0f0', borderBottom: '2px solid #e0e0e0' }}>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Timestamp</th>
                    <th style={{ padding: '12px', textAlign: 'center' }}>Status</th>
                    <th style={{ padding: '12px', textAlign: 'center' }}>Records Imported</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {syncLogs.length > 0 ? (
                    syncLogs.map((log, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid #e0e0e0' }}>
                        <td style={{ padding: '12px', fontSize: '0.9em' }}>{new Date(log.timestamp).toLocaleString()}</td>
                        <td style={{ padding: '12px', textAlign: 'center' }}>
                          <span style={{ background: log.status === 'completed' ? '#c6f6d5' : log.status === 'failed' ? '#fecaca' : '#feebc8', color: log.status === 'completed' ? '#166534' : log.status === 'failed' ? '#7f1d1d' : '#7c2d12', padding: '6px 12px', borderRadius: '6px', fontWeight: '600' }}>
                            {log.status}
                          </span>
                        </td>
                        <td style={{ padding: '12px', textAlign: 'center', fontWeight: '600' }}>{log.recordsImported || 0}</td>
                        <td style={{ padding: '12px' }}>{log.details}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="4" style={{ padding: '20px', textAlign: 'center', color: '#999' }}>No sync logs yet. Click "Start Full Sync" to begin.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ marginTop: '30px', padding: '15px', background: '#f0f9ff', borderRadius: '8px', borderLeft: '4px solid #2563eb' }}>
              <h3 style={{ marginTop: '0' }}>Setup Instructions</h3>
              <ol style={{ marginBottom: '0' }}>
                <li><strong>Collect without setup:</strong> Use the Field Data Collection page; no platform credentials or MongoDB are needed</li>
                <li><strong>For team sharing:</strong> Keep the app running on the host computer and share its IPv4 address with teammates on the same Wi-Fi</li>
                <li><strong>For Kobo:</strong> Configure its server URL, API token and project asset UID in the server environment; use MongoDB for persistent imported dashboard records</li>
                <li><strong>Restart after configuration:</strong> Run <code style={{ background: '#e0e0e0', padding: '2px 6px', borderRadius: '3px' }}>npm run dev-full</code></li>
                <li><strong>Test or sync:</strong> Select the configured platform, then use the connection or sync buttons</li>
              </ol>
            </div>
          </div>
        )}

        {activePage === 'users' && authUser.role === 'admin' && (
          <AccountManagement users={managedUsers} onReload={reloadManagedUsers} />
        )}

        {/* Settings Page */}
        {activePage === 'settings' && (
          <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
            <h2>⚙ Settings</h2>
            <div style={{ marginTop: '20px' }}>
              <div style={{ marginBottom: '20px', paddingBottom: '20px', borderBottom: '1px solid #e0e0e0' }}>
                <h3>System Settings</h3>
                {authUser.role === 'admin' && (
                  <form onSubmit={saveCollectionPreference} style={{ maxWidth: '520px', margin: '12px 0 20px' }}>
                    <label style={{ display: 'block', fontWeight: '600' }}>
                      Preferred data collection tool
                      <select
                        value={draftPreferredCollectionTool}
                        onChange={(event) => setDraftPreferredCollectionTool(event.target.value)}
                        style={{ display: 'block', width: '100%', marginTop: '6px', padding: '11px', border: '1px solid #cbd5e1', borderRadius: '7px', background: 'white', font: 'inherit' }}
                      >
                        {collectionToolOptions.map((tool) => <option key={tool.id} value={tool.id}>{tool.label}</option>)}
                      </select>
                    </label>
                    <p style={{ margin: '7px 0 10px', color: '#64748b' }}>
                      This team-wide preference does not change the shared form or send data to the selected external service. Submissions continue to be saved in this app.
                    </p>
                    <button type="submit" disabled={isSavingCollectionPreference} style={{ padding: '10px 14px', border: 'none', borderRadius: '7px', background: '#1d4ed8', color: 'white', fontWeight: '700', cursor: isSavingCollectionPreference ? 'wait' : 'pointer' }}>
                      {isSavingCollectionPreference ? 'Saving…' : 'Save preferred tool'}
                    </button>
                    {preferenceMessage && (
                      <p role="status" style={{ margin: '10px 0 0', color: preferenceMessage.success ? '#166534' : '#991b1b' }}>
                        {preferenceMessage.text}
                      </p>
                    )}
                  </form>
                )}
                {authUser.role === 'admin' && (
                  <section style={{ maxWidth: '900px', margin: '18px 0 24px', padding: '16px', border: '1px solid #cbd5e1', borderRadius: '9px' }}>
                    <h3 style={{ marginTop: 0 }}>Shared BMU / landing-site register</h3>
                    <p style={{ color: '#475569' }}>
                      Add approved site names and villages here. These entries become the phone-friendly dropdown choices for all collectors. Coordinates are optional; GPS can be captured in the field.
                    </p>
                    <form onSubmit={addCollectionSite} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '12px', alignItems: 'end' }}>
                      <label style={{ fontWeight: '600' }}>
                        BMU / landing-site name
                        <input required maxLength="160" value={siteDirectoryForm.name} onChange={(event) => setSiteDirectoryForm((form) => ({ ...form, name: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', border: '1px solid #cbd5e1', borderRadius: '7px', font: 'inherit' }} />
                      </label>
                      <label style={{ fontWeight: '600' }}>
                        Village / location
                        <input required maxLength="160" value={siteDirectoryForm.location} onChange={(event) => setSiteDirectoryForm((form) => ({ ...form, location: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', border: '1px solid #cbd5e1', borderRadius: '7px', font: 'inherit' }} />
                      </label>
                      <label style={{ fontWeight: '600' }}>
                        Latitude (optional)
                        <input type="number" step="any" min="-90" max="90" value={siteDirectoryForm.latitude} onChange={(event) => setSiteDirectoryForm((form) => ({ ...form, latitude: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', border: '1px solid #cbd5e1', borderRadius: '7px', font: 'inherit' }} />
                      </label>
                      <label style={{ fontWeight: '600' }}>
                        Longitude (optional)
                        <input type="number" step="any" min="-180" max="180" value={siteDirectoryForm.longitude} onChange={(event) => setSiteDirectoryForm((form) => ({ ...form, longitude: event.target.value }))} style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', border: '1px solid #cbd5e1', borderRadius: '7px', font: 'inherit' }} />
                      </label>
                      <button type="submit" disabled={isSavingSiteDirectory} style={{ padding: '11px 14px', border: 'none', borderRadius: '7px', background: '#1d4ed8', color: 'white', fontWeight: '700', cursor: isSavingSiteDirectory ? 'wait' : 'pointer' }}>
                        {isSavingSiteDirectory ? 'Adding…' : 'Add site'}
                      </button>
                    </form>
                    {siteDirectoryMessage && (
                      <p role="status" style={{ color: siteDirectoryMessage.success ? '#166534' : '#991b1b' }}>{siteDirectoryMessage.text}</p>
                    )}
                    {collectionSites.length ? (
                      <div style={{ display: 'grid', gap: '8px', marginTop: '14px' }}>
                        {collectionSites.map((site) => (
                          <div key={site.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '10px', borderRadius: '7px', background: '#f8fafc' }}>
                            <span><strong>{site.name}</strong> — {site.location}{site.latitude !== undefined ? ` (${site.latitude}, ${site.longitude})` : ''}</span>
                            <button type="button" disabled={Boolean(removingSiteId)} onClick={() => removeCollectionSite(site)} style={{ padding: '7px 10px', border: '1px solid #fecaca', borderRadius: '6px', background: '#fff1f2', color: '#991b1b', fontWeight: '600', cursor: removingSiteId ? 'wait' : 'pointer' }}>
                              {removingSiteId === site.id ? 'Removing…' : 'Remove'}
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p style={{ marginBottom: 0, color: '#64748b' }}>No approved sites have been added yet.</p>
                    )}
                  </section>
                )}
                <p style={{ margin: '12px 0', color: '#475569' }}>
                  GPS is requested automatically when the Field Data Collection form opens. Phone/tablet browsers require HTTPS and the user&apos;s location permission.
                </p>
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                  <input type="checkbox" defaultChecked style={{ width: '18px', height: '18px' }} />
                  <span>Email Notifications</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input type="checkbox" defaultChecked style={{ width: '18px', height: '18px' }} />
                  <span>Mobile Alerts</span>
                </label>
              </div>

              <div style={{ marginBottom: '20px', paddingBottom: '20px', borderBottom: '1px solid #e0e0e0' }}>
                <h3>Account security</h3>
                <p>Signed in as <strong>{authUser.username}</strong> ({authUser.role}).</p>
                <ChangePasswordForm />
              </div>

              <div>
                <h3>About</h3>
                <p>Fish Monitoring App · Siaya County Fisheries</p>
              </div>
            </div>
          </div>
        )}
        <footer className="app-attribution">
          <span>Designed by</span>
          <img src="/arising-tech-logo.jpg" alt="Arising Tech Consultancy Ltd logo" />
          <strong>Arising Tech Consultancy Ltd</strong>
        </footer>
      </main>
    </div>
  );
}

function Card({ title, value, color }) {
  return (
    <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
      <h4 style={{ color: '#666', margin: '0 0 10px 0' }}>{title}</h4>
      <div style={{ fontSize: '28px', fontWeight: 'bold', color, margin: '10px 0 0 0' }}>
        {value}
      </div>
    </div>
  );
}