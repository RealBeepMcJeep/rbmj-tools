import modelUrl from '../assets/nn_mob_target.lua?url';
import { loadCachedTextAsset, type CachedAssetSource } from './modelCache';
import { parseMobTargetModel, type MobTargetModel } from './mobTargetNn';

export const MOB_TARGET_CACHE_NAME = 'rbmj-tools-nn-v1';
export const MOB_TARGET_CACHE_PREFIX = 'nn_mob_target-';

export interface LoadedMobTargetModel {
  model: MobTargetModel;
  source: CachedAssetSource;
  fromMemory: boolean;
  loadMs: number;
}

let memoizedResult: LoadedMobTargetModel | null = null;
let inflightPromise: Promise<LoadedMobTargetModel> | null = null;

export function getMemoizedMobTargetModel(): LoadedMobTargetModel | null {
  return memoizedResult ? { ...memoizedResult, fromMemory: true } : null;
}

export function loadMobTargetModel(): Promise<LoadedMobTargetModel> {
  if (memoizedResult) {
    return Promise.resolve({ ...memoizedResult, fromMemory: true });
  }
  if (inflightPromise) {
    return inflightPromise;
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let parsedModel: MobTargetModel | null = null;
  inflightPromise = loadCachedTextAsset(modelUrl, {
    cacheName: MOB_TARGET_CACHE_NAME,
    prefix: MOB_TARGET_CACHE_PREFIX,
    validate: (text) => {
      try {
        parsedModel = parseMobTargetModel(text);
        return true;
      } catch {
        parsedModel = null;
        return false;
      }
    },
  })
    .then(({ text, source }) => {
      const model = parsedModel ?? parseMobTargetModel(text);
      const loadMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      const result: LoadedMobTargetModel = {
        model,
        source,
        fromMemory: false,
        loadMs,
      };
      memoizedResult = result;
      return result;
    })
    .catch((err) => {
      inflightPromise = null;
      throw err;
    });

  return inflightPromise;
}
