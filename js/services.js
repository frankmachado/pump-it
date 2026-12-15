import { STORAGE_KEY, CONFIG_KEY, DEFAULT_CONFIG, DEFAULT_DATA, normalizeWarmupSets } from './data.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getDatabase, onValue, ref, runTransaction } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

function getFirebaseApp(config) {
  const { firebaseApiKey, firebaseAuthDomain, firebaseProjectId, firebaseAppId } = config;
  if (!firebaseApiKey || !firebaseAuthDomain || !firebaseProjectId || !firebaseAppId) {
    throw new Error('Preencha as configurações do Firebase Authentication.');
  }
  return initializeApp({
    apiKey: firebaseApiKey,
    authDomain: firebaseAuthDomain,
    projectId: firebaseProjectId,
    appId: firebaseAppId,
    databaseURL: getFirebaseDatabaseRoot(config.firebaseUrl) || undefined
  }, `pump-it-${firebaseProjectId}-${firebaseApiKey.slice(0, 8)}`);
}

function getFirebaseAuth(config) {
  return getAuth(getFirebaseApp(config));
}

export function watchFirebaseAuth(config, onChange, onError) {
  return onAuthStateChanged(getFirebaseAuth(config), onChange, onError);
}

export function watchFirebaseAccountData(config, user, onData, onError) {
  if (!user?.uid) throw new Error('Usuário Firebase ausente.');
  const databaseUrl = getFirebaseDatabaseRoot(config.firebaseUrl);
  if (!databaseUrl) throw new Error('URL do Realtime Database ausente.');
  const database = getDatabase(getFirebaseApp(config), databaseUrl);
  return onValue(
    ref(database, `users/${user.uid}/appData`),
    snapshot => onData(snapshot.val()),
    onError
  );
}

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function valuesMatch(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function getArrayItemKey(item) {
  if (!isRecord(item)) return null;
  if (typeof item.id === 'string' || typeof item.id === 'number') return `id:${item.id}`;
  if (typeof item.day === 'number') return `day:${item.day}`;
  return null;
}

function mergeKeyedArray(remote, base, local) {
  const toMap = values => new Map(values.map(item => [getArrayItemKey(item), item]));
  const remoteMap = toMap(remote);
  const baseMap = toMap(base);
  const localMap = toMap(local);
  const merged = new Map(remoteMap);

  baseMap.forEach((baseItem, key) => {
    if (!localMap.has(key)) {
      if (remoteMap.has(key) && valuesMatch(remoteMap.get(key), baseItem)) merged.delete(key);
      return;
    }
    const localItem = localMap.get(key);
    if (valuesMatch(localItem, baseItem)) return;
    merged.set(
      key,
      remoteMap.has(key)
        ? mergeChangedValue(remoteMap.get(key), baseItem, localItem)
        : cloneValue(localItem)
    );
  });

  localMap.forEach((localItem, key) => {
    if (!baseMap.has(key) && !remoteMap.has(key)) merged.set(key, cloneValue(localItem));
    else if (!baseMap.has(key) && remoteMap.has(key)) {
      merged.set(key, mergeChangedValue(remoteMap.get(key), {}, localItem));
    }
  });

  const orderedKeys = [...remoteMap.keys(), ...[...localMap.keys()].filter(key => !remoteMap.has(key))];
  return orderedKeys.filter(key => merged.has(key)).map(key => merged.get(key));
}

function mergeChangedArray(remote, base, local) {
  const arraysHaveKeys = [remote, base, local].every(values =>
    values.every(item => getArrayItemKey(item) !== null) &&
    new Set(values.map(getArrayItemKey)).size === values.length
  );
  if (arraysHaveKeys) return mergeKeyedArray(remote, base, local);

  const baseIsLocalPrefix = base.every((item, index) => valuesMatch(item, local[index]));
  const baseIsRemotePrefix = base.every((item, index) => valuesMatch(item, remote[index]));
  if (baseIsLocalPrefix && baseIsRemotePrefix) {
    const additions = [...remote.slice(base.length), ...local.slice(base.length)];
    const merged = [...base];
    additions.forEach(item => {
      if (!merged.some(existing => valuesMatch(existing, item))) merged.push(cloneValue(item));
    });
    return merged;
  }
  return cloneValue(local);
}

function mergeChangedValue(remote, base, local) {
  if (valuesMatch(local, base)) return cloneValue(remote);
  if (isRecord(remote) && isRecord(base) && isRecord(local)) {
    const merged = cloneValue(remote);
    const keys = new Set([...Object.keys(base), ...Object.keys(local)]);
    keys.forEach(key => {
      if (!Object.hasOwn(local, key)) {
        if (Object.hasOwn(base, key) && valuesMatch(remote[key], base[key])) delete merged[key];
        return;
      }
      if (!Object.hasOwn(base, key)) {
        if (!Object.hasOwn(remote, key)) merged[key] = cloneValue(local[key]);
        else merged[key] = mergeChangedValue(remote[key], {}, local[key]);
        return;
      }
      if (valuesMatch(local[key], base[key])) return;
      if (!Object.hasOwn(remote, key)) {
        merged[key] = cloneValue(local[key]);
        return;
      }
      merged[key] = mergeChangedValue(remote[key], base[key], local[key]);
    });
    return merged;
  }
  if (Array.isArray(remote) && Array.isArray(base) && Array.isArray(local)) {
    return mergeChangedArray(remote, base, local);
  }
  return cloneValue(local);
}

export function authenticateWithEmail(config, email, password, createAccount = false) {
  const auth = getFirebaseAuth(config);
  return createAccount
    ? createUserWithEmailAndPassword(auth, email, password)
    : signInWithEmailAndPassword(auth, email, password);
}

export async function authenticateWithProvider(config, providerName) {
  if (providerName !== 'google') throw new Error('Provedor de autenticação não suportado.');
  const auth = getFirebaseAuth(config);
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch (error) {
    await setPersistence(auth, browserSessionPersistence);
  }
  const isAppleMobile = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  if (isAppleMobile) {
    await signInWithRedirect(auth, provider);
    return null;
  }
  return await signInWithPopup(auth, provider);
}

export async function resolveFirebaseRedirect(config) {
  const auth = getFirebaseAuth(config);
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch (error) {
    await setPersistence(auth, browserSessionPersistence);
  }
  return await getRedirectResult(auth);
}

export function requestPasswordReset(config, email) {
  return sendPasswordResetEmail(getFirebaseAuth(config), email);
}

export function signOutFirebase(config) {
  return signOut(getFirebaseAuth(config));
}

export function loadPersistedState() {
  let config = { ...DEFAULT_CONFIG };
  let data = JSON.parse(JSON.stringify(DEFAULT_DATA));

  try {
    const savedCfg = localStorage.getItem(CONFIG_KEY);
    if (savedCfg) config = { ...config, ...JSON.parse(savedCfg) };
  } catch (e) {
    console.warn('Erro ao ler config local:', e);
  }

  if (Number(config.defaultRestSeconds) === 90) config.defaultRestSeconds = 120;
  config.firebaseUrl = config.firebaseUrl || DEFAULT_CONFIG.firebaseUrl;
  config.firebaseApiKey = config.firebaseApiKey || DEFAULT_CONFIG.firebaseApiKey;
  config.firebaseAuthDomain = config.firebaseAuthDomain || DEFAULT_CONFIG.firebaseAuthDomain;
  config.firebaseProjectId = config.firebaseProjectId || DEFAULT_CONFIG.firebaseProjectId;
  config.firebaseAppId = config.firebaseAppId || DEFAULT_CONFIG.firebaseAppId;

  try {
    const savedData = localStorage.getItem(STORAGE_KEY);
    if (savedData) {
      const parsed = JSON.parse(savedData);
      if (parsed && Array.isArray(parsed.sharedSplits) && parsed.profiles) {
        data = parsed;
      }
    }
  } catch (e) {
    console.warn('Erro ao ler dados locais:', e);
  }

  ['bakkari', 'raissa'].forEach(key => {
    if (!data.profiles[key]) {
      data.profiles[key] = JSON.parse(JSON.stringify(DEFAULT_DATA.profiles[key]));
    }
    if (!data.profiles[key].nutrition) {
      data.profiles[key].nutrition = JSON.parse(JSON.stringify(DEFAULT_DATA.profiles[key].nutrition));
    }
  });

  return { config, data };
}

export function savePersistedState(data, config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Erro ao salvar no navegador:', e);
  }
}

export function getCleanFirebaseUrl(firebaseUrl) {
  let url = (firebaseUrl || '').trim();
  if (!url) return '';
  url = url.replace(/\/+$/, '');
  if (!url.endsWith('.json')) url += '/pump_it_shared.json';
  return url;
}

function getFirebaseUserUrl(firebaseUrl, uid, path, token) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !uid || !token) throw new Error('Firebase, usuário ou token ausente.');
  return `${root}/users/${encodeURIComponent(uid)}/${path}.json?auth=${encodeURIComponent(token)}`;
}

function getFirebaseDatabaseRoot(firebaseUrl) {
  return (firebaseUrl || '').trim().replace(/\/+$/, '').replace(/\/pump_it_shared\.json$/i, '').replace(/\.json$/i, '');
}

async function firebaseUserRequest(firebaseUrl, user, path, options = {}) {
  const token = await user.getIdToken();
  const res = await fetch(getFirebaseUserUrl(firebaseUrl, user.uid, path, token), options);
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
  return res.json();
}

export async function syncPushFirebase(data, config, user, baseData = null) {
  if (!user?.uid) throw new Error('Usuário Firebase ausente.');
  const databaseUrl = getFirebaseDatabaseRoot(config.firebaseUrl);
  if (!databaseUrl) throw new Error('URL do Realtime Database ausente.');
  const database = getDatabase(getFirebaseApp(config), databaseUrl);
  const result = await runTransaction(
    ref(database, `users/${user.uid}/appData`),
    currentData => {
      if (currentData === null) return cloneValue(data);
      if (baseData === null) return currentData;
      return mergeChangedValue(currentData, baseData, data);
    },
    { applyLocally: false }
  );
  if (!result.committed) throw new Error('O Firebase não confirmou a sincronização dos dados.');
  return result.snapshot.val();
}

export function syncPullFirebase(firebaseUrl, user) {
  return firebaseUserRequest(firebaseUrl, user, 'appData');
}

export function loadAccountProfile(firebaseUrl, user) {
  return firebaseUserRequest(firebaseUrl, user, 'profileKey');
}

export async function saveAccountProfile(firebaseUrl, user, profileKey) {
  await firebaseUserRequest(firebaseUrl, user, 'profileKey', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profileKey)
  });
}

export function loadAccountUsername(firebaseUrl, user) {
  return firebaseUserRequest(firebaseUrl, user, 'username');
}

export async function saveAccountUsername(firebaseUrl, user, username) {
  await firebaseUserRequest(firebaseUrl, user, 'username', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(username)
  });
}

export async function fetchPublicWorkoutCheckins(firebaseUrl, options = {}) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root) throw new Error('URL do Realtime Database ausente.');
  const { limit = 25, startAt, endAt } = options;
  const query = new URLSearchParams({ orderBy: '"createdAt"', limitToLast: String(limit) });
  if (startAt !== undefined) query.set('startAt', String(startAt));
  if (endAt !== undefined) query.set('endAt', String(endAt));
  const res = await fetch(`${root}/publicCheckins.json?${query}`);
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
  return (await res.json()) || {};
}

function validateOptionalCheckinFields(checkin) {
  const cardioTypes = new Set(['corrida', 'caminhada', 'ciclismo']);
  if (checkin.distanceKm !== undefined &&
    (!cardioTypes.has(checkin.activityType) ||
      !Number.isFinite(checkin.distanceKm) ||
      checkin.distanceKm < 0 ||
      checkin.distanceKm > 10000)) {
    throw new Error('A distância cardio deve estar entre 0 e 10.000 km.');
  }
  if (checkin.routePoints !== undefined &&
    (!cardioTypes.has(checkin.activityType) ||
      !Array.isArray(checkin.routePoints) ||
      checkin.routePoints.length > 1500 ||
      checkin.routePoints.some(point =>
        !Array.isArray(point) ||
        point.length !== 2 ||
        !Number.isFinite(point[0]) ||
        !Number.isFinite(point[1]) ||
        point[0] < -90 ||
        point[0] > 90 ||
        point[1] < -180 ||
        point[1] > 180
      ))) {
    throw new Error('O trajeto deve conter no máximo 1.500 coordenadas GPS válidas.');
  }
  if (checkin.locationLabel !== undefined &&
    (typeof checkin.locationLabel !== 'string' || checkin.locationLabel.length > 100)) {
    throw new Error('O nome do local deve ter no máximo 100 caracteres.');
  }
  if (checkin.locationTime !== undefined &&
    (typeof checkin.locationTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(checkin.locationTime))) {
    throw new Error('O horário do local deve estar no formato HH:MM.');
  }
}

export async function savePublicWorkoutCheckin(firebaseUrl, user, checkin, postId = null) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !user?.uid) throw new Error('Firebase ou usuário ausente.');
  validateOptionalCheckinFields(checkin);
  if (checkin.photoDataUrl && checkin.photoDataUrl.length >= 115 * 1024) {
    throw new Error('A foto precisa ter menos de 115 KB após a compressão.');
  }

  const token = await user.getIdToken();
  const id = postId || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const url = `${root}/publicCheckins/${id}.json?auth=${encodeURIComponent(token)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...checkin, uid: user.uid })
  });
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
  return id;
}

export async function updatePublicWorkoutCheckin(firebaseUrl, user, postId, checkin) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !user?.uid || !postId) throw new Error('Firebase, usuário ou check-in ausente.');
  validateOptionalCheckinFields(checkin);
  if (checkin.photoDataUrl && checkin.photoDataUrl.length >= 115 * 1024) {
    throw new Error('A foto precisa ter menos de 115 KB após a compressão.');
  }

  const token = await user.getIdToken();
  const url = `${root}/publicCheckins/${encodeURIComponent(postId)}.json?auth=${encodeURIComponent(token)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...checkin, uid: user.uid })
  });
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
}

export async function deletePublicWorkoutCheckin(firebaseUrl, user, postId) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !user?.uid || !postId) throw new Error('Firebase, usuário ou check-in ausente.');

  const token = await user.getIdToken();
  const url = `${root}/publicCheckins/${encodeURIComponent(postId)}.json?auth=${encodeURIComponent(token)}`;
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
}

export async function updatePublicWorkoutCheckinPhoto(firebaseUrl, user, postId, photoDataUrl) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !user?.uid || !postId) throw new Error('Firebase, usuário ou check-in ausente.');
  if (!photoDataUrl || photoDataUrl.length >= 115 * 1024) {
    throw new Error('A foto precisa ter menos de 115 KB após a compressão.');
  }

  const token = await user.getIdToken();
  const url = `${root}/publicCheckins/${encodeURIComponent(postId)}/photoDataUrl.json?auth=${encodeURIComponent(token)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(photoDataUrl)
  });
  if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
}

export async function syncPullLegacyFirebase(firebaseUrl, user) {
  const url = getCleanFirebaseUrl(firebaseUrl);
  if (!url) return null;
  const token = await user.getIdToken();
  const separator = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${separator}auth=${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.json();
}

export async function callGeminiApi(apiKey, payload, maxRetries = 1, model = "gemini-3.5-flash-lite") {
  const cleanKey = (apiKey || "").trim();
  if (!cleanKey) throw new Error("Informe uma Gemini API Key na aba Config.");
  const apiUrl = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(cleanKey);
  let delay = 1000;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(apiUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
      clearTimeout(timer);
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const apiMsg = errBody?.error?.message || ("HTTP " + response.status);
        if (response.status === 429 && attempt < maxRetries) { await new Promise(r => setTimeout(r, delay)); delay *= 2; continue; }
        throw new Error(apiMsg);
      }
      return await response.json();
    } catch (err) {
      clearTimeout(timer);
      const finalErr = err?.name === "AbortError" ? new Error("Tempo esgotado (30s) ao analisar. Tente uma foto mais leve.") : err;
      if (attempt === maxRetries) throw finalErr;
      await new Promise(r => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

export function parseAiJson(rawText) {
  if (!rawText) throw new Error('Resposta vazia');
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  const workoutLists = [
    parsed?.suggestedWorkouts,
    parsed?.workouts,
    parsed?.splits,
    Array.isArray(parsed?.week) ? parsed.week.map(day => day?.workout || day).filter(isRecord) : null,
    Array.isArray(parsed) ? parsed : null
  ].filter(Array.isArray);
  workoutLists.forEach(workouts => {
    workouts.forEach(workout => {
      if (Array.isArray(workout?.exercises)) {
        workout.exercises.forEach(exercise => {
          if (exercise && typeof exercise === 'object') {
            exercise.warmupSets = normalizeWarmupSets(exercise.warmupSets);
            const restSeconds = Number(exercise.restSeconds ?? exercise.rest);
            exercise.restSeconds = Number.isFinite(restSeconds) && restSeconds > 0
              ? restSeconds
              : 120;
            exercise.warmupNotes = typeof exercise.warmupNotes === 'string'
              ? exercise.warmupNotes
              : '';
          }
        });
      }
    });
  });
  return parsed;
}

function getExerciseMovementPattern(exercise) {
  const name = String(exercise?.name || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const patterns = [
    [/supino\s+(?:reto|horizontal)/, 'chest-press-flat'],
    [/supino\s+inclinado/, 'chest-press-incline'],
    [/supino\s+declinado/, 'chest-press-decline'],
    [/supino/, 'chest-press'],
    [/crucifixo|crossover/, 'chest-fly'],
    [/puxada|pulldown/, 'vertical-pull'],
    [/remada/, 'horizontal-row'],
    [/agachamento|leg press|afundo|passada|bulgaro/, 'knee-dominant'],
    [/romeno|stiff|terra|good morning/, 'hip-hinge'],
    [/extensora/, 'knee-extension'],
    [/flexora/, 'knee-flexion'],
    [/elevacao pelvica|hip thrust|glute bridge/, 'hip-thrust'],
    [/abducao/, 'abduction'],
    [/panturrilha/, 'calf-raise'],
    [/desenvolvimento/, 'overhead-press'],
    [/elevacao lateral/, 'lateral-raise'],
    [/face pull|crucifixo inverso|deltoide posterior/, 'rear-delt'],
    [/rosca.*(?:martelo|hammer)|(?:martelo|hammer).*rosca/, 'hammer-curl'],
    [/rosca.*inclinado|inclinado.*rosca/, 'incline-curl'],
    [/rosca/, 'standard-curl'],
    [/triceps.*(?:frances|overhead)|(?:frances|overhead).*triceps/, 'overhead-triceps'],
    [/triceps.*testa|testa.*triceps/, 'lying-triceps'],
    [/triceps/, 'cable-triceps']
  ];
  return patterns.find(([pattern]) => pattern.test(name))?.[1] || `name:${name}`;
}

export function isWorkoutExerciseRedundant(first, second) {
  if (getExerciseMovementPattern(first) !== getExerciseMovementPattern(second)) return false;
  const canonicalize = group => group === 'ombro_posterior' ? 'ombros' : group;
  const firstGroups = Array.isArray(first?.muscleGroups) ? first.muscleGroups.map(canonicalize) : [];
  const secondGroups = Array.isArray(second?.muscleGroups) ? second.muscleGroups.map(canonicalize) : [];
  return !firstGroups.length || !secondGroups.length ||
    firstGroups.some(group => secondGroups.includes(group));
}

function buildLocalFallbackWorkouts(trainingFocus = '') {
  const focus = trainingFocus.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const lowerTerms = [/glute/, /quadril/, /quadriceps?/, /perna/, /coxa/, /panturrilha/, /posterior de (?:coxa|perna)/];
  const upperTerms = [/peito/, /costas/, /ombro/, /biceps?/, /triceps?/, /bracos?/];
  const lowerScore = lowerTerms.filter(term => term.test(focus)).length;
  const upperScore = upperTerms.filter(term => term.test(focus)).length;
  const lowerPriority = lowerScore > upperScore;
  const upperPriority = upperScore > lowerScore;
  const focusLowerGlutes = /glute|quadril/.test(focus);
  const focusLowerQuads = /quadriceps?|coxa/.test(focus);
  const focusUpperShouldersBack = /ombro|costas/.test(focus);
  const focusUpperArms = /biceps?|triceps?|bracos?/.test(focus);
  const regions = lowerPriority
    ? ['lower', 'upper', 'lower', 'upper', 'lower']
    : ['upper', 'lower', 'upper', 'lower', 'upper'];

  const exercise = (name, region, muscleGroup, workingSets = 3, repsRange = '8-12 repetições') => ({
    name,
    warmupSets: 0,
    workingSets,
    restSeconds: 120,
    repsRange,
    region,
    muscleGroups: [muscleGroup]
  });
  const lowerRoutines = focusLowerGlutes
    ? [
        {
          splitName: 'Inferior A • Foco Glúteo e Quadril',
          focusGroups: ['gluteos', 'posterior'],
          exercises: [
            exercise('Elevação pélvica', 'lower', 'gluteos'),
            exercise('Abdução de quadril', 'lower', 'gluteos', 3, '12-15 repetições'),
            exercise('Levantamento romeno', 'lower', 'posterior')
          ]
        },
        {
          splitName: 'Inferior B • Foco Quadríceps',
          focusGroups: ['quadriceps', 'panturrilhas'],
          exercises: [
            exercise('Agachamento ou leg press', 'lower', 'quadriceps'),
            exercise('Cadeira extensora', 'lower', 'quadriceps', 3, '10-15 repetições'),
            exercise('Panturrilha em pé', 'lower', 'panturrilhas', 4, '10-15 repetições')
          ]
        },
        {
          splitName: 'Inferior C • Foco Posterior e Glúteos',
          focusGroups: ['posterior', 'gluteos'],
          exercises: [
            exercise('Levantamento romeno', 'lower', 'posterior'),
            exercise('Mesa flexora', 'lower', 'posterior', 3, '10-15 repetições'),
            exercise('Coice na polia', 'lower', 'gluteos', 3, '12-15 repetições')
          ]
        }
      ]
    : focusLowerQuads
      ? [
          {
            splitName: 'Inferior A • Foco Quadríceps',
            focusGroups: ['quadriceps', 'panturrilhas'],
            exercises: [
              exercise('Agachamento ou leg press', 'lower', 'quadriceps'),
              exercise('Cadeira extensora', 'lower', 'quadriceps', 3, '10-15 repetições'),
              exercise('Panturrilha em pé', 'lower', 'panturrilhas', 4, '10-15 repetições')
            ]
          },
          {
            splitName: 'Inferior B • Foco Glúteos e Posteriores',
            focusGroups: ['gluteos', 'posterior'],
            exercises: [
              exercise('Elevação pélvica', 'lower', 'gluteos'),
              exercise('Levantamento romeno', 'lower', 'posterior'),
              exercise('Mesa flexora', 'lower', 'posterior', 3, '10-15 repetições')
            ]
          },
          {
            splitName: 'Inferior C • Quadríceps e Glúteos',
            focusGroups: ['quadriceps', 'gluteos'],
            exercises: [
              exercise('Afundo ou passada', 'lower', 'quadriceps', 3, '8-12 por perna'),
              exercise('Agachamento', 'lower', 'quadriceps'),
              exercise('Abdução de quadril', 'lower', 'gluteos', 3, '12-15 repetições')
            ]
          }
        ]
      : [
          {
            splitName: 'Inferior A • Quadríceps e Panturrilhas',
            focusGroups: ['quadriceps', 'panturrilhas'],
            exercises: [
              exercise('Agachamento ou leg press', 'lower', 'quadriceps'),
              exercise('Cadeira extensora', 'lower', 'quadriceps', 3, '10-15 repetições'),
              exercise('Panturrilha em pé', 'lower', 'panturrilhas', 4, '10-15 repetições')
            ]
          },
          {
            splitName: 'Inferior B • Posteriores e Glúteos',
            focusGroups: ['posterior', 'gluteos'],
            exercises: [
              exercise('Levantamento romeno', 'lower', 'posterior'),
              exercise('Mesa flexora', 'lower', 'posterior', 3, '10-15 repetições'),
              exercise('Elevação pélvica', 'lower', 'gluteos')
            ]
          },
          {
            splitName: 'Inferior C • Foco complementar',
            focusGroups: ['quadriceps', 'gluteos'],
            exercises: [
              exercise('Afundo ou passada', 'lower', 'quadriceps', 3, '8-12 por perna'),
              exercise('Agachamento', 'lower', 'quadriceps'),
              exercise('Abdução de quadril', 'lower', 'gluteos', 3, '12-15 repetições')
            ]
          }
        ];
  const upperRoutines = focusUpperShouldersBack
    ? [
        {
          splitName: 'Superior A • Foco Ombros e Costas',
          focusGroups: ['ombros', 'costas'],
          exercises: [
            exercise('Desenvolvimento com halteres', 'upper', 'ombros'),
            exercise('Remada baixa', 'upper', 'costas'),
            exercise('Elevação lateral', 'upper', 'ombros', 3, '12-15 repetições')
          ]
        },
        {
          splitName: 'Superior B • Foco Costas e Bíceps',
          focusGroups: ['costas', 'biceps', 'ombro_posterior'],
          exercises: [
            exercise('Puxada frontal', 'upper', 'costas'),
            exercise('Face pull', 'upper', 'ombro_posterior', 3, '12-15 repetições'),
            exercise('Rosca direta', 'upper', 'biceps', 3, '10-15 repetições')
          ]
        },
        {
          splitName: 'Superior C • Foco Braços e Ombros',
          focusGroups: ['biceps', 'triceps', 'ombros'],
          exercises: [
            exercise('Rosca alternada', 'upper', 'biceps'),
            exercise('Tríceps na polia', 'upper', 'triceps'),
            exercise('Elevação lateral', 'upper', 'ombros', 3, '12-15 repetições')
          ]
        }
      ]
    : focusUpperArms
      ? [
          {
            splitName: 'Superior A • Foco Braços',
            focusGroups: ['biceps', 'triceps'],
            exercises: [
              exercise('Rosca direta', 'upper', 'biceps'),
              exercise('Tríceps na polia', 'upper', 'triceps'),
              exercise('Rosca martelo', 'upper', 'biceps', 3, '10-15 repetições')
            ]
          },
          {
            splitName: 'Superior B • Foco Ombros e Peito',
            focusGroups: ['ombros', 'peito'],
            exercises: [
              exercise('Desenvolvimento com halteres', 'upper', 'ombros'),
              exercise('Supino inclinado', 'upper', 'peito'),
              exercise('Elevação lateral', 'upper', 'ombros', 3, '12-15 repetições')
            ]
          },
          {
            splitName: 'Superior C • Costas e Braços',
            focusGroups: ['costas', 'biceps', 'triceps'],
            exercises: [
              exercise('Remada baixa', 'upper', 'costas'),
              exercise('Rosca alternada', 'upper', 'biceps'),
              exercise('Tríceps francês', 'upper', 'triceps')
            ]
          }
        ]
      : [
          {
            splitName: 'Superior A • Foco Peito e Ombros',
            focusGroups: ['peito', 'ombros', 'triceps'],
            exercises: [
              exercise('Supino reto', 'upper', 'peito'),
              exercise('Desenvolvimento com halteres', 'upper', 'ombros'),
              exercise('Tríceps na polia', 'upper', 'triceps')
            ]
          },
          {
            splitName: 'Superior B • Foco Costas e Braços',
            focusGroups: ['costas', 'biceps', 'ombro_posterior'],
            exercises: [
              exercise('Puxada frontal', 'upper', 'costas'),
              exercise('Face pull', 'upper', 'ombro_posterior', 3, '12-15 repetições'),
              exercise('Rosca direta', 'upper', 'biceps')
            ]
          },
          {
            splitName: 'Superior C • Foco Complementar',
            focusGroups: ['peito', 'costas', 'ombros'],
            exercises: [
              exercise('Supino inclinado', 'upper', 'peito', 2, '10-12 repetições'),
              exercise('Remada unilateral', 'upper', 'costas', 2, '10-12 repetições'),
              exercise('Elevação lateral', 'upper', 'ombros', 2, '12-15 repetições')
            ]
          }
        ];

  const accessoriesByGroup = {
    quadriceps: ['Agachamento búlgaro', 'Afundo guiado', 'Cadeira extensora unilateral'],
    posterior: ['Flexora sentada', 'Good morning leve', 'Pull-through na polia'],
    gluteos: ['Coice na polia', 'Abdução de quadril', 'Passada longa'],
    quadril: ['Abdução de quadril', 'Coice na polia', 'Passada lateral com faixa'],
    panturrilhas: ['Panturrilha sentada', 'Panturrilha no leg press', 'Elevação unilateral de panturrilha'],
    peito: ['Supino inclinado', 'Crucifixo na máquina', 'Crossover na polia'],
    costas: ['Remada unilateral', 'Puxada com pegada neutra', 'Pulldown com braços retos'],
    ombros: ['Elevação lateral', 'Desenvolvimento na máquina', 'Elevação frontal leve'],
    ombro_posterior: ['Crucifixo inverso', 'Face pull', 'Remada alta para deltoide posterior'],
    biceps: ['Rosca martelo', 'Rosca alternada', 'Rosca no banco inclinado'],
    triceps: ['Tríceps francês', 'Tríceps testa', 'Extensão unilateral na polia']
  };
  const completeRoutine = (routine, region) => {
    const exercises = [];
    const addExerciseIfDistinct = exerciseItem => {
      if (exercises.some(existing => isWorkoutExerciseRedundant(existing, exerciseItem))) return false;
      exercises.push(exerciseItem);
      return true;
    };
    routine.exercises.forEach(addExerciseIfDistinct);
    for (const group of routine.focusGroups) {
        for (const name of accessoriesByGroup[group] || []) {
          if (exercises.length >= 6) break;
          addExerciseIfDistinct(exercise(name, region, group, 2, '10-15 repetições'));
        }
        if (exercises.length >= 6) break;
    }
    const warmedGroups = new Set();
    const intermediateMovementPattern = /leg press|supino|remada|puxada|desenvolvimento|flexora sentada/;
    const synergisticGroupsFor = name => {
      if (/supino|crucifixo|crossover/.test(name)) return ['triceps', 'ombros'];
      if (/desenvolvimento/.test(name)) return ['triceps'];
      if (/remada|puxada|face pull/.test(name)) return ['biceps', 'ombro_posterior'];
      if (/agachamento|leg press|afundo|passada/.test(name)) return ['gluteos', 'quadriceps'];
      if (/romeno|stiff|terra|flexora/.test(name)) return ['posterior', 'gluteos'];
      return [];
    };
    const preparedExercises = exercises.map(exerciseItem => {
      const normalizedName = exerciseItem.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const groups = [...new Set([...(exerciseItem.muscleGroups || []), ...synergisticGroupsFor(normalizedName)])];
      const hasNewGroup = groups.some(group => !warmedGroups.has(group));
      const warmupSets = hasNewGroup ? 2 : intermediateMovementPattern.test(normalizedName) ? 1 : 0;
      groups.forEach(group => warmedGroups.add(group));
      return {
        ...exerciseItem,
        warmupSets: normalizeWarmupSets(warmupSets),
        workingSets: Math.min(3, Math.max(2, Number(exerciseItem.workingSets) || 3)),
        restSeconds: 120
      };
    });
    return { ...routine, exercises: preparedExercises };
  };
  const lowerIndex = { value: 0 };
  const upperIndex = { value: 0 };
  const sessions = regions.map((region, index) => {
    const routines = region === 'lower' ? lowerRoutines : upperRoutines;
    const pointer = region === 'lower' ? lowerIndex : upperIndex;
    const routine = completeRoutine(routines[pointer.value++], region);
    return { sequence: index + 1, ...routine };
  });

  if (!lowerPriority && !upperPriority) {
    sessions[0].splitName = `Superior A • ${focusUpperShouldersBack ? 'Ombros e Costas' : 'Foco equilibrado'}`;
  }
  return sessions;
}

export function buildLocalFallbackPlan(profileName, objective, stats, prefs, includeWorkout, availableFoods = '', trainingSetup = '', trainingFocus = '') {
  const weightMatch = (stats || '').match(/(?:peso\s*:\s*)?(\d{2,3}(?:[.,]\d+)?)\s*kg/i);
  const bodyWeight = weightMatch ? Number(weightMatch[1].replace(',', '.')) : (profileName === 'Bakkari' ? 78 : 60);
  const heightMatch = (stats || '').match(/(?:altura\s*:\s*)?(\d[,.]\d{1,2})\s*m/i);
  const ageMatch = (stats || '').match(/(?:idade\s*:\s*)?(\d{1,3})\s*anos?/i);
  const sex = /sexo\s*:\s*(?:mulher|feminino)/i.test(stats || '') ? 'female'
    : /sexo\s*:\s*(?:homem|masculino)/i.test(stats || '') ? 'male' : 'other';
  const heightCm = heightMatch ? Number(heightMatch[1].replace(',', '.')) * 100 : 165;
  const age = ageMatch ? Number(ageMatch[1]) : 30;
  const activityMatch = (stats || '').match(/atividade\s*:\s*([\d.]+)/i);
  const activityFactor = activityMatch ? Number(activityMatch[1]) : 1.55;
  const bmr = 10 * bodyWeight + 6.25 * heightCm - 5 * age +
    (sex === 'male' ? 5 : sex === 'female' ? -161 : -78);
  const maintenanceCalories = Math.round(bmr * activityFactor);
  const bmi = bodyWeight / ((heightCm / 100) ** 2);
  const isCutRequested = objective.toLowerCase().includes('definição') || objective.toLowerCase().includes('emagrecimento');
  const isHealthyWeight = bmi >= 18.5 && bmi < 25;
  const isSafeToCut = bmi >= 25;
  const isBulk = objective.toLowerCase().includes('hipertrofia');

  const calories = Math.max(0, maintenanceCalories + (isBulk ? 300 : isCutRequested && isSafeToCut ? -375 : 0));
  const protein = Math.round(bodyWeight * (isBulk ? 1.8 : 2.0));
  const fat = Math.round(bodyWeight * 0.8);
  const carbs = Math.max(80, Math.round((calories - (protein * 4 + fat * 9)) / 4));
  const pantryAlternative = availableFoods
    ? `Adapte usando o que informou ter em casa (${availableFoods}), mantendo uma fonte de proteína e um acompanhamento.`
    : 'Substitua por alimentos equivalentes que já tiver em casa, mantendo proteína e acompanhamento.';

  return {
    dailyTargets: { calories, protein, carbs, fat },
    mealsPlan: [
      {
        title: 'Café da Manhã Proteico',
        foods: `3 ovos mexidos + 2 fatias de pão integral + 1 banana (${prefs || 'rotina padrão'})`,
        calories: Math.round(calories * 0.24),
        protein: Math.round(protein * 0.24),
        alternatives: [
          'Iogurte natural com aveia e uma fruta disponível.',
          pantryAlternative
        ]
      },
      {
        title: 'Almoço (Refeição Principal)',
        foods: '150g peito de frango grelhado + arroz branco/integral + feijão + salada verde com 1 col. azeite',
        calories: Math.round(calories * 0.34),
        protein: Math.round(protein * 0.34),
        alternatives: [
          'Troque o frango por ovos, atum ou carne magra; mantenha arroz, feijão ou uma opção equivalente.',
          pantryAlternative
        ]
      },
      {
        title: 'Lanche da Tarde / Pré-Treino',
        foods: '1 scoop de whey protein + 40g aveia + 1 fruta ou iogurte natural',
        calories: Math.round(calories * 0.16),
        protein: Math.round(protein * 0.18),
        alternatives: [
          'Iogurte ou leite com fruta e aveia.',
          pantryAlternative
        ]
      },
      {
        title: 'Jantar / Pós-Treino',
        foods: '150g patinho moído ou tilápia + batata inglesa/mandioca + legumes cozidos',
        calories: Math.round(calories * 0.26),
        protein: Math.round(protein * 0.24),
        alternatives: [
          'Frango, ovos ou atum com arroz, batata ou mandioca.',
          pantryAlternative
        ]
      }
    ],
    strategyTip: `Estimativa por Mifflin-St Jeor: TMB ${Math.round(bmr)} kcal e GET ${maintenanceCalories} kcal. ${isCutRequested && isHealthyWeight ? 'Seu IMC já está em faixa saudável; priorize manutenção e recomposição corporal, sem meta de perda de peso.' : isCutRequested && !isSafeToCut ? 'Não recomende perda de peso abaixo da faixa saudável; procure orientação profissional.' : ''} Meta para ${bodyWeight}kg (${objective}): ${calories} kcal, ${protein}g de proteína e ${fat}g de gordura. ${availableFoods ? `Adapte as opções aos alimentos informados: ${availableFoods}.` : ''} ${trainingSetup ? `Considere a experiência/equipamentos informados: ${trainingSetup}.` : ''} ${trainingFocus ? `Prioridade de treino informada: ${trainingFocus}.` : ''} Ajuste porções conforme sua rotina e orientação profissional.`,
    suggestedWorkouts: includeWorkout ? buildLocalFallbackWorkouts(trainingFocus) : []
  };
}

export function buildLocalCoachReply(userMsg, profile, nut, visibleSplits) {
  const q = userMsg.toLowerCase();
  const prot = nut.goal.protein;
  const kcal = nut.goal.calories;

  if (q.includes('substitu') || q.includes('frango') || q.includes('carne') || q.includes('peixe') || q.includes('ovo')) {
    return `Equivalências para 150g de peito de frango grelhado (~46g proteína • 240 kcal):\n\n• 160g de tilápia ou merluza grelhada + 1 col. chá de azeite (~38g prot)\n• 140g de patinho moído ou alcatra limpa (~43g prot)\n• 150g de lombo suíno assado (~42g prot)\n• 4 ovos inteiros + 3 claras mexidas (~36g prot)\n\nPara a meta do ${profile.name} (${prot}g prot/dia), mantenha a porção pesada já pronta.`;
  }

  if (q.includes('pós-treino') || q.includes('pos-treino') || q.includes('pos treino') || q.includes('pós treino') || q.includes('whey')) {
    return `Opções práticas de pós-treino para o ${profile.name} bater ${prot}g de proteína:\n\n1. Refeição sólida: 150g de frango ou patinho + 150g de arroz branco ou batata inglesa (~45g prot).\n2. Shake rápido: 1,5 scoop de Whey (35g) + 1 banana + 200ml de leite desnatado (~38g prot).\n3. Lanche proteico: 170g de iogurte natural desnatado + 1 scoop de Whey + 30g de aveia (~33g prot).`;
  }

  if (q.includes('arroz') || q.includes('carbo') || q.includes('batata') || q.includes('macarr') || q.includes('pão')) {
    return `Substituições para 100g de arroz branco cozido (~28g carbo • 128 kcal):\n\n• 140g de batata inglesa cozida ou assada\n• 115g de batata-doce cozida\n• 95g de mandioca/aipim cozida\n• 90g de macarrão cozido\n• 2 fatias (50g) de pão de forma tradicional ou integral`;
  }

  if (q.includes('treino') || q.includes('montar') || q.includes('ficha') || q.includes('divisão') || q.includes('divisao')) {
    const current = visibleSplits.length > 0 ? visibleSplits.map(s => s.name).join(', ') : 'nenhuma ficha ainda';
    return `Fichas atuais de ${profile.name}: ${current}.\n\nPara gerar uma divisão semanal personalizada com cinco fichas diferentes e dois dias livres, vá em Dieta IA → Gerar Plano, informe objetivo, dados, preferências e alimentos que tem em casa. Depois, use "Salvar agenda" para criar e agendar as cinco fichas. Você também pode montar ou editar cada ficha manualmente na aba Fichas.`;
  }

  return `Meta atual de ${profile.name} (${nut.goal.objective}): ${kcal} kcal | ${prot}g Proteína | ${nut.goal.carbs}g Carbo | ${nut.goal.fat}g Gordura.\n\nPode me perguntar sobre montagem de treinos, progressão de carga ou substituições de refeições!`;
}