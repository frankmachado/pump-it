import { STORAGE_KEY, CONFIG_KEY, DEFAULT_CONFIG, DEFAULT_DATA } from './data.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  GoogleAuthProvider,
  OAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

function getFirebaseAuth(config) {
  const { firebaseApiKey, firebaseAuthDomain, firebaseProjectId, firebaseAppId } = config;
  if (!firebaseApiKey || !firebaseAuthDomain || !firebaseProjectId || !firebaseAppId) {
    throw new Error('Preencha as configurações do Firebase Authentication.');
  }
  const app = initializeApp({
    apiKey: firebaseApiKey,
    authDomain: firebaseAuthDomain,
    projectId: firebaseProjectId,
    appId: firebaseAppId,
    databaseURL: config.firebaseUrl || undefined
  }, `pump-it-${firebaseProjectId}-${firebaseApiKey.slice(0, 8)}`);
  return getAuth(app);
}

export function watchFirebaseAuth(config, onChange, onError) {
  return onAuthStateChanged(getFirebaseAuth(config), onChange, onError);
}

export function authenticateWithEmail(config, email, password, createAccount = false) {
  const auth = getFirebaseAuth(config);
  return createAccount
    ? createUserWithEmailAndPassword(auth, email, password)
    : signInWithEmailAndPassword(auth, email, password);
}

export async function authenticateWithProvider(config, providerName) {
  const auth = getFirebaseAuth(config);
  const provider = providerName === 'apple' ? new OAuthProvider('apple.com') : new GoogleAuthProvider();
  if (providerName === 'apple') {
    provider.addScope('email');
    provider.addScope('name');
  }
  return await signInWithPopup(auth, provider);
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

export async function syncPushFirebase(data, firebaseUrl, user) {
  await firebaseUserRequest(firebaseUrl, user, 'appData', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return true;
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

export async function savePublicWorkoutCheckin(firebaseUrl, user, checkin, postId = null) {
  const root = getFirebaseDatabaseRoot(firebaseUrl);
  if (!root || !user?.uid) throw new Error('Firebase ou usuário ausente.');
  if (checkin.photoDataUrl && checkin.photoDataUrl.length >= 120 * 1024) {
    throw new Error('A foto precisa ter menos de 120 KB após a compressão.');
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
  if (checkin.photoDataUrl && checkin.photoDataUrl.length >= 120 * 1024) {
    throw new Error('A foto precisa ter menos de 120 KB após a compressão.');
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
  if (!photoDataUrl || photoDataUrl.length >= 120 * 1024) {
    throw new Error('A foto precisa ter menos de 120 KB após a compressão.');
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

export async function callGeminiApi(apiKey, payload, maxRetries = 2) {
  const cleanKey = (apiKey || '').trim();
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${cleanKey}`;
  let delay = 1000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        if (response.status === 429 && attempt < maxRetries) {
          await new Promise(r => setTimeout(r, delay));
          delay *= 2;
          continue;
        }
        throw new Error('HTTP ' + response.status);
      }
      return await response.json();
    } catch (err) {
      if (attempt === maxRetries) throw err;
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
  return JSON.parse(cleaned);
}

export function buildLocalFallbackPlan(profileName, objective, stats, prefs, includeWorkout, availableFoods = '', trainingSetup = '') {
  const weightMatch = (stats || '').match(/(\d{2,3})\s*kg/i);
  const bodyWeight = weightMatch ? parseInt(weightMatch[1], 10) : (profileName === 'Bakkari' ? 78 : 60);
  const isCut = objective.toLowerCase().includes('definição') || objective.toLowerCase().includes('emagrecimento');
  const isBulk = objective.toLowerCase().includes('hipertrofia');

  const calories = Math.round(bodyWeight * (isCut ? 26 : isBulk ? 34 : 30));
  const protein = Math.round(bodyWeight * 2.0);
  const fat = Math.round(bodyWeight * 0.85);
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
    strategyTip: `Meta estimada para ${bodyWeight}kg (${objective}): cerca de ${protein}g de proteína em 4 refeições. ${availableFoods ? `Adapte as opções aos alimentos informados: ${availableFoods}.` : ''} ${trainingSetup ? `Considere a experiência/equipamentos informados: ${trainingSetup}.` : ''} Ajuste porções conforme sua rotina e orientação profissional.`,
    suggestedWorkouts: includeWorkout ? [
      {
        sequence: 1,
        workoutType: 'leg1',
        splitName: 'Leg 1 • Quadríceps e panturrilhas',
        focusGroups: ['quadriceps', 'panturrilhas'],
        exercises: [
          { name: 'Agachamento ou leg press', warmupSets: 1, workingSets: 3, repsRange: '8-12 repetições', region: 'lower', muscleGroups: ['quadriceps'] },
          { name: 'Cadeira extensora', warmupSets: 0, workingSets: 3, repsRange: '10-15 repetições', region: 'lower', muscleGroups: ['quadriceps'] },
          { name: 'Panturrilha em pé ou sentada', warmupSets: 0, workingSets: 4, repsRange: '10-15 repetições', region: 'lower', muscleGroups: ['panturrilhas'] }
        ]
      },
      {
        sequence: 2,
        workoutType: 'push',
        splitName: 'Push • Peito, ombros e tríceps',
        focusGroups: ['peito', 'ombros', 'triceps'],
        exercises: [
          { name: 'Supino reto (barra, halteres ou máquina)', warmupSets: 1, workingSets: 3, repsRange: '8-12 repetições', region: 'upper', muscleGroups: ['peito'] },
          { name: 'Desenvolvimento com halteres ou máquina', warmupSets: 0, workingSets: 3, repsRange: '8-12 repetições', region: 'upper', muscleGroups: ['ombros'] },
          { name: 'Tríceps na polia', warmupSets: 0, workingSets: 3, repsRange: '10-15 repetições', region: 'upper', muscleGroups: ['triceps'] }
        ]
      },
      {
        sequence: 3,
        workoutType: 'pull',
        splitName: 'Pull • Costas, bíceps e ombro posterior',
        focusGroups: ['costas', 'biceps', 'ombro_posterior'],
        exercises: [
          { name: 'Puxada frontal', warmupSets: 1, workingSets: 3, repsRange: '8-12 repetições', region: 'upper', muscleGroups: ['costas'] },
          { name: 'Remada baixa', warmupSets: 0, workingSets: 3, repsRange: '8-12 repetições', region: 'upper', muscleGroups: ['costas'] },
          { name: 'Face pull ou crucifixo inverso', warmupSets: 0, workingSets: 3, repsRange: '12-15 repetições', region: 'upper', muscleGroups: ['ombro_posterior'] },
          { name: 'Rosca direta', warmupSets: 0, workingSets: 3, repsRange: '10-15 repetições', region: 'upper', muscleGroups: ['biceps'] }
        ]
      },
      {
        sequence: 4,
        workoutType: 'leg2',
        splitName: 'Leg 2 • Posteriores e glúteos',
        focusGroups: ['posterior', 'gluteos'],
        exercises: [
          { name: 'Levantamento romeno com halteres', warmupSets: 1, workingSets: 3, repsRange: '8-12 repetições', region: 'lower', muscleGroups: ['posterior'] },
          { name: 'Mesa flexora', warmupSets: 0, workingSets: 3, repsRange: '10-15 repetições', region: 'lower', muscleGroups: ['posterior'] },
          { name: 'Elevação pélvica', warmupSets: 0, workingSets: 3, repsRange: '8-12 repetições', region: 'lower', muscleGroups: ['gluteos'] }
        ]
      },
      {
        sequence: 5,
        workoutType: 'upper',
        splitName: 'Upper Foco • Superiores complementares',
        focusGroups: ['peito', 'costas', 'ombros'],
        exercises: [
          { name: 'Supino inclinado com halteres', warmupSets: 1, workingSets: 2, repsRange: '10-12 repetições', region: 'upper', muscleGroups: ['peito'] },
          { name: 'Remada unilateral', warmupSets: 0, workingSets: 2, repsRange: '10-12 repetições', region: 'upper', muscleGroups: ['costas'] },
          { name: 'Elevação lateral', warmupSets: 0, workingSets: 2, repsRange: '12-15 repetições', region: 'upper', muscleGroups: ['ombros'] }
        ]
      }
    ] : []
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