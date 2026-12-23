export type ServerId = "deno" | "typescript";
export interface RouteConfig {
    match: string;
    server: ServerId;
}
export interface RouterOptions {
    overrides?: RouteConfig[];
    workspaceRoot?: string;
}
export declare function uriToPath(uri: string): string;
export declare function clearRouterCache(): void;
export declare function routeFile(filePath: string, options?: RouterOptions): ServerId;
