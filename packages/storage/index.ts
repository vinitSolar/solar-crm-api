import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../logger/index.js";
import { env } from "../config/index.js";

class StorageService {
    private s3Client?: S3Client;
    private provider: "local" | "s3";
    private bucketName?: string | undefined;
    private localUploadPath: string;
    private baseUrl?: string;

    constructor() {
        this.provider = env.STORAGE.PROVIDER;

        // Locate the workspace root dynamically based on the current module's location
        const currentDir = path.dirname(fileURLToPath(import.meta.url));
        let workspaceRoot = currentDir;
        
        // Traverse upwards until we find the project root (which contains the 'apps' and 'packages' directories)
        while (workspaceRoot !== path.dirname(workspaceRoot)) {
            const hasApps = fsSync.existsSync(path.join(workspaceRoot, "apps"));
            const hasPackages = fsSync.existsSync(path.join(workspaceRoot, "packages"));
            if (hasApps && hasPackages) {
                break;
            }
            workspaceRoot = path.dirname(workspaceRoot);
        }

        // Fallback to process.cwd() if project structure isn't matched
        if (!fsSync.existsSync(path.join(workspaceRoot, "apps"))) {
            workspaceRoot = process.cwd();
        }

        this.localUploadPath = path.resolve(workspaceRoot, "apps/api/public/uploads");
        this.baseUrl = env.APP.URL.replace(/\/$/, "");

        if (this.provider === "s3") {
            this.bucketName = env.STORAGE.BUCKET;
            const isR2 = Boolean(env.STORAGE.ACCOUNT_ID && env.STORAGE.ACCOUNT_ID !== "dummy");

            this.s3Client = new S3Client({
                region: isR2 ? "auto" : (env.STORAGE.REGION || "ap-south-1"),
                ...(isR2 ? { endpoint: `https://${env.STORAGE.ACCOUNT_ID}.r2.cloudflarestorage.com` } : {}),
                ...(env.STORAGE.ACCESS_KEY_ID && env.STORAGE.SECRET_ACCESS_KEY
                    ? {
                        credentials: {
                            accessKeyId: env.STORAGE.ACCESS_KEY_ID,
                            secretAccessKey: env.STORAGE.SECRET_ACCESS_KEY,
                        },
                    }
                    : {}),
            });
            logger.info(`StorageService initialized with ${isR2 ? "Cloudflare R2" : "AWS S3"} provider`);
        } else {
            logger.info("StorageService initialized with Local provider");
            this.ensureLocalDirectory();
        }
    }

    private async ensureLocalDirectory() {
        try {
            await fs.mkdir(this.localUploadPath, { recursive: true });
        } catch (error) {
            logger.error("Failed to create local upload directory", error);
        }
    }

    /**
     * Resolves a relative storage path (key) to a full public URL.
     * Backwards-compatible: if the value is already a full URL, returns as-is.
     */
    getPublicUrl(filePath: string | null | undefined): string | null {
        if (!filePath) return null;
        // Already a full URL (legacy data) — return as-is
        if (filePath.startsWith("http://") || filePath.startsWith("https://")) return filePath;
        const cleanPath = filePath.replace(/^\/+/, "");
        // Resolve dynamically based on current provider config
        if (this.provider === "s3") {
            const publicUrl = env.STORAGE.PUBLIC_URL;
            if (publicUrl) {
                return `${publicUrl.replace(/\/$/, "")}/${cleanPath}`;
            }
            if (env.STORAGE.ACCOUNT_ID && env.STORAGE.ACCOUNT_ID !== "dummy") {
                return `https://${env.STORAGE.ACCOUNT_ID}.r2.cloudflarestorage.com/${this.bucketName}/${cleanPath}`;
            }
            return `https://${this.bucketName}.s3.${env.STORAGE.REGION || "ap-south-1"}.amazonaws.com/${cleanPath}`;
        }
        // Local provider
        return `${this.baseUrl}/public/uploads/${cleanPath}`;
    }

    /**
     * Extracts the relative storage key from a full URL or relative path.
     * Examples:
     *  "http://localhost:5000/public/uploads/products/123/images/abc.jpg" -> "products/123/images/abc.jpg"
     *  "https://backend.sunselect.in/public/uploads/products/123/images/abc.jpg" -> "products/123/images/abc.jpg"
     *  "/public/uploads/products/123/images/abc.jpg" -> "products/123/images/abc.jpg"
     *  "products/123/images/abc.jpg" -> "products/123/images/abc.jpg"
     */
    extractStorageKey(filePathOrUrl: string | null | undefined): string | null {
        if (!filePathOrUrl) return null;
        let p = filePathOrUrl.trim();
        try {
            if (p.startsWith("http://") || p.startsWith("https://")) {
                const parsed = new URL(p);
                p = parsed.pathname;
            } else {
                p = (p.split("?")[0] || "").split("#")[0] || p;
            }
        } catch {
            // Keep p as-is if URL parsing fails
        }
        // Normalize backslashes to forward slashes
        p = p.replace(/\\/g, "/");
        // Decode URI component safely
        try {
            p = decodeURIComponent(p);
        } catch {}
        // Remove leading /public/uploads/ or public/uploads/
        p = p.replace(/^\/?public\/uploads\//, "");
        // If bucket name is at the start of the path, strip it
        if (this.bucketName) {
            const bucketPattern = new RegExp(`^\\/?${this.bucketName}\\/`);
            p = p.replace(bucketPattern, "");
        }
        // Remove any leading slashes
        p = p.replace(/^\/+/, "");
        return p || null;
    }

    getLocalFilePath(key: string): string {
        return path.join(this.localUploadPath, key);
    }

    async uploadFile(buffer: Buffer, originalName: string, mimeType: string, folder: string = "general"): Promise<string> {
        const { path } = await this.uploadFileWithPath(buffer, originalName, mimeType, folder);
        return path;
    }

    /**
     * Uploads a file buffer and returns both the public URL and the relative storage path (key).
     */
    async uploadFileWithPath(buffer: Buffer, originalName: string, mimeType: string, folder: string = "general"): Promise<{ url: string; path: string }> {
        const ext = path.extname(originalName) || "";
        const fileName = `${uuidv4()}${ext}`;
        const key = `${folder}/${fileName}`;

        if (this.provider === "s3") {
            if (!this.s3Client || !this.bucketName) {
                throw new Error("S3 client is not properly configured");
            }

            const command = new PutObjectCommand({
                Bucket: this.bucketName,
                Key: key,
                Body: buffer,
                ContentType: mimeType,
            });

            await this.s3Client.send(command);

            // Generate public URL (assumes Cloudflare R2 / AWS S3 public bucket structure or custom domain / CDN)
            let url = "";
            if (env.STORAGE.PUBLIC_URL) {
                url = `${env.STORAGE.PUBLIC_URL.replace(/\/$/, "")}/${key}`;
            } else if (env.STORAGE.ACCOUNT_ID && env.STORAGE.ACCOUNT_ID !== "dummy") {
                url = `https://${env.STORAGE.ACCOUNT_ID}.r2.cloudflarestorage.com/${this.bucketName}/${key}`;
            } else {
                url = `https://${this.bucketName}.s3.${env.STORAGE.REGION || "ap-south-1"}.amazonaws.com/${key}`;
            }
            return { url, path: key };
        } else {
            // Local storage
            const targetDir = path.join(this.localUploadPath, folder);
            await fs.mkdir(targetDir, { recursive: true });

            const filePath = path.join(targetDir, fileName);
            await fs.writeFile(filePath, buffer);

            // Return public URL assuming express static serves apps/api/public at /public
            const url = `${this.baseUrl}/public/uploads/${key}`;
            return { url, path: key };
        }
    }

    /**
     * Deletes a file given its storage key or full public URL.
     */
    async deleteFile(filePathOrUrl: string | null | undefined): Promise<boolean> {
        if (!filePathOrUrl) return false;
        const key = this.extractStorageKey(filePathOrUrl);
        if (!key) return false;

        try {
            if (this.provider === "s3") {
                if (this.s3Client && this.bucketName) {
                    const command = new DeleteObjectCommand({
                        Bucket: this.bucketName,
                        Key: key,
                    });
                    await this.s3Client.send(command);
                    logger.info(`StorageService: Deleted S3 file key: ${key}`);
                    return true;
                }
            } else {
                const localPath = this.getLocalFilePath(key);
                if (fsSync.existsSync(localPath)) {
                    await fs.unlink(localPath);
                    logger.info(`StorageService: Deleted local file: ${localPath}`);
                    return true;
                }
            }
        } catch (error) {
            logger.warn(`StorageService: Failed to delete file '${key}'`, { error });
        }
        return false;
    }
}

export const storageService = new StorageService();
