-- Add optional meta_keywords column to seo_metadata
ALTER TABLE seo_metadata
  ADD COLUMN meta_keywords VARCHAR(500) NULL AFTER meta_description;
