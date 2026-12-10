-- Migration 066: Add terms_and_conditions to product_categories table
ALTER TABLE product_categories ADD COLUMN IF NOT EXISTS terms_and_conditions TEXT;
