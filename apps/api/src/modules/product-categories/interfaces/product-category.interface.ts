export interface IProductCategory {
    id: string;
    uid: string;
    name: string;
    description: string | null;
    termsAndConditions: string | null;
    image: string | null;
    sortOrder: number;
    isDynamic: number;
    isActive: number;
    isDeleted: number;
    deletedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    createdBy: string | null;
    updatedBy: string | null;
    deletedBy: string | null;
}

export interface ICreateProductCategoryRequest {
    name: string;
    description?: string;
    termsAndConditions?: string | null;
    terms_and_conditions?: string | null;
    image?: string;
    sortOrder?: number;
    specifications?: {
        specificationUid: string;
        isRequired?: number;
        sortOrder?: number;
    }[];
}

export interface IUpdateProductCategoryRequest {
    name?: string;
    description?: string;
    termsAndConditions?: string | null;
    terms_and_conditions?: string | null;
    image?: string;
    sortOrder?: number;
    isActive?: number;
    specifications?: {
        specificationUid: string;
        isRequired?: number;
        sortOrder?: number;
    }[];
}

export interface IProductCategoryPaginationQuery {
    page: number;
    limit: number;
    search?: string;
    status?: "active" | "deleted" | "all";
}
