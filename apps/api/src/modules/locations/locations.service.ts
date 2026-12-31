import { locationsRepository } from './locations.repository.js';
import { getOrSetCache, safeCacheGet, safeCacheSet } from '@packages/redis/index.js';
import type { State, District, City } from './locations.types.js';

const ONE_DAY_SECONDS = 86400;
const ONE_WEEK_SECONDS = 604800;

export class LocationsService {
    public async getStates(): Promise<State[]> {
        return getOrSetCache('cache:locations:states', ONE_DAY_SECONDS, () => locationsRepository.getStates());
    }

    public async getDistrictsByState(stateUid: string): Promise<District[]> {
        return getOrSetCache(`cache:locations:districts:${stateUid}`, ONE_DAY_SECONDS, () => locationsRepository.getDistrictsByState(stateUid));
    }

    public async getCitiesByState(stateUid: string): Promise<City[]> {
        return getOrSetCache(`cache:locations:cities:state:${stateUid}`, ONE_DAY_SECONDS, () => locationsRepository.getCitiesByState(stateUid));
    }

    public async getCitiesByDistrict(districtUid: string): Promise<City[]> {
        return getOrSetCache(`cache:locations:cities:dist:${districtUid}`, ONE_DAY_SECONDS, () => locationsRepository.getCitiesByDistrict(districtUid));
    }

    public async getCities(stateUid?: string): Promise<Array<{ name: string; state_uid: string; state_name: string }>> {
        const key = stateUid ? `cache:locations:cities-unique:state:${stateUid}` : 'cache:locations:cities-unique:all';
        return getOrSetCache(key, ONE_DAY_SECONDS, () => locationsRepository.getCities(stateUid));
    }

    public async getLocationByPincode(pincode: number): Promise<any> {
        return getOrSetCache(`cache:locations:pincode:${pincode}`, ONE_WEEK_SECONDS, () => locationsRepository.getLocationByPincode(pincode));
    }

    public async getLocalitiesByPincode(pincode: number): Promise<any[]> {
        const cacheKey = `cache:locations:localities:${pincode}`;
        const cached = await safeCacheGet<any[]>(cacheKey);
        if (cached && cached.length > 0) {
            return cached;
        }
        const localities = await locationsRepository.getLocalitiesByPincode(pincode);
        if (localities.length > 0) {
            safeCacheSet(cacheKey, localities, ONE_WEEK_SECONDS).catch(() => {});
        }
        return localities;
    }
}

export const locationsService = new LocationsService();

