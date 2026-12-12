export interface ICreateMenuRequest {
    name: string;
    code: string;
    route?: string;
    icon?: string;
    parentUid?: string;
    sortOrder?: number;
    web?: number;
    mobile?: number;
}

export interface IUpdateMenuRequest {
    name?: string;
    code?: string;
    route?: string;
    icon?: string;
    parentUid?: string;
    sortOrder?: number;
    isActive?: number;
    web?: number;
    mobile?: number;
}

export interface IMenuPaginationQuery {
    page: number;
    limit: number;
    search?: string;
    status?: "active" | "deleted" | "all";
}
