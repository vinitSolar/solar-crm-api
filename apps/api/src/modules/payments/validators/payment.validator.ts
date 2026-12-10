import { z } from "zod";
import type { Request, Response, NextFunction } from "express";

export const createPaymentSchema = z.object({
    body: z.object({
        leadUid: z.string({ message: "Lead UID is required" }).uuid("Invalid Lead UID format"),
        amount: z.coerce.number({ message: "Amount is required" }).min(0, "Amount must be a positive number"),
        paymentMethod: z.coerce.number({ message: "Payment method is required" }).int().min(0).max(6),
        transactionReference: z.string().optional(),
        paymentDate: z.string({ message: "Payment date is required" }), // Accept ISO string
        imageProof: z.string().optional().or(z.literal("")),
        notes: z.string().optional(),
    }).superRefine((val, ctx) => {
        const ref = String(val.transactionReference ?? "").trim();
        if (val.paymentMethod === 3 && !ref) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["transactionReference"],
                message: "Cheque number is required",
            });
        } else if ((val.paymentMethod === 1 || val.paymentMethod === 4) && !ref) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["transactionReference"],
                message: "Transaction number is required",
            });
        }
    }),
});

export const updatePaymentSchema = z.object({
    params: z.object({
        uid: z.string().uuid("Invalid UID format"),
    }),
    body: z.object({
        amount: z.coerce.number().min(0, "Amount must be a positive number").optional(),
        paymentMethod: z.coerce.number().int().min(0).max(6).optional(),
        transactionReference: z.string().optional(),
        paymentDate: z.string().optional(),
        imageProof: z.string().optional().or(z.literal("")),
        notes: z.string().optional(),
    }).strict().superRefine((val, ctx) => {
        if (val.paymentMethod === 3 && val.transactionReference !== undefined && !val.transactionReference.trim()) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["transactionReference"],
                message: "Cheque number is required",
            });
        } else if ((val.paymentMethod === 1 || val.paymentMethod === 4) && val.transactionReference !== undefined && !val.transactionReference.trim()) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["transactionReference"],
                message: "Transaction number is required",
            });
        }
    }),
});

export const getByUidSchema = z.object({
    params: z.object({
        uid: z.string().uuid("Invalid UID format"),
    }),
});

export const getByLeadUidSchema = z.object({
    params: z.object({
        leadUid: z.string().uuid("Invalid Lead UID format"),
    }),
});

export const paginationSchema = z.object({
    body: z.object({
        page: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        search: z.string().optional(),
        status: z.enum(["active", "deleted", "all"]).optional(),
        leadUid: z.string().uuid("Invalid Lead UID format").optional(), // specific filter for lead
        quotationUid: z.string().uuid("Invalid Quotation UID format").optional().or(z.literal("")),
        projectUid: z.string().uuid("Invalid Project UID format").optional().or(z.literal("")),
    }),
});

export const validatePaymentRequest = (schema: z.ZodSchema) => {
    return async (req: Request, res: Response, next: NextFunction) => {
        try {
            await schema.parseAsync({
                body: req.body,
                query: req.query,
                params: req.params,
            });
            next();
        } catch (error) {
            if (error instanceof z.ZodError) {
                res.status(400).json({
                    success: false,
                    message: "Validation failed",
                    errors: error.issues.map((err) => ({
                        field: err.path.join("."),
                        message: err.message,
                    })),
                });
                return;
            }
            next(error);
        }
    };
};
