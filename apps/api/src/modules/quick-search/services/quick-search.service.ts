import type { QuickSearchRepository } from "../repositories/quick-search.repository.js";
import type { ICustomerOverviewResponse, IQuickSearchItem } from "../types/quick-search.types.js";
import { CustomError } from "../../../middlewares/error.middleware.js";

export class QuickSearchService {
    private readonly repository: QuickSearchRepository;

    constructor(repository: QuickSearchRepository) {
        this.repository = repository;
    }

    async search(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        query: string,
        limitPerSection = 5,
    ): Promise<IQuickSearchItem[]> {
        const access = await this.repository.getUserAccess(tenantUid, userUid, roleUid);
        return this.repository.search(tenantUid, userUid, query, access, limitPerSection);
    }

    async getCustomerOverview(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        params: { leadUid?: string; projectUid?: string; surveyUid?: string },
    ): Promise<ICustomerOverviewResponse> {
        const access = await this.repository.getUserAccess(tenantUid, userUid, roleUid);
        const overview = await this.repository.getCustomerOverview(tenantUid, userUid, access, params);
        if (!overview) {
            throw new CustomError("Customer record not found or not accessible.", 404);
        }
        return overview;
    }
}
