export const STORAGE_KEY = 'pump_it_data_clean_v1';
export const CONFIG_KEY = 'pump_it_config_clean_v1';

export function normalizeWarmupSets(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

export const DEFAULT_CONFIG = {
  activeProfile: 'bakkari',
  selectedSplitId: '',
  activeExerciseIndex: 0,
  workoutViewMode: 'card',
  dietaSubTab: 'plano',
  firebaseUrl: 'https://pump-it-ebfd0-default-rtdb.firebaseio.com',
  firebaseApiKey: 'AIzaSyD-gIIQFLD9rbOzDDFt6zQYc9DqIQ84M1Y',
  firebaseAuthDomain: 'pump-it-ebfd0.firebaseapp.com',
  firebaseProjectId: 'pump-it-ebfd0',
  firebaseAppId: '1:394099469637:web:34c913b621805069c1a22c',
  geminiApiKey: '',
  autoSync: true,
  defaultRestSeconds: 120,
  lastSyncedAt: null
};

export const DEFAULT_DATA = {
  sharedSplits: [],
  profiles: {
    bakkari: {
      name: 'Bakkari',
      avatarDataUrl: '',
      bio: '',
      weeklySchedule: null,
      checkins: [],
      refs: {},
      logs: {},
      workoutHistory: [],
      activeSession: null,
      nutrition: {
        goal: { objective: 'Hipertrofia', calories: 2500, protein: 175, carbs: 280, fat: 70 },
        meals: [],
        dietPlan: null,
        chatHistory: []
      }
    },
    raissa: {
      name: 'Raíssa',
      avatarDataUrl: '',
      bio: '',
      weeklySchedule: null,
      checkins: [],
      refs: {},
      logs: {},
      workoutHistory: [],
      activeSession: null,
      nutrition: {
        goal: { objective: 'Definição & Tonificação', calories: 1850, protein: 135, carbs: 190, fat: 55 },
        meals: [],
        dietPlan: null,
        chatHistory: []
      }
    }
  }
};