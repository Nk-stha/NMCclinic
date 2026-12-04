-- Rows the suite creates: form submissions named "E2E …" that also carry the suite's phone/email
-- marker (see specs/forms-and-interactions.spec.ts), and the seeded filter category/post (exact slugs).
DELETE FROM appointment_requests WHERE full_name LIKE 'E2E %' AND phone = '+977 9800000000';
DELETE FROM contact_inquiries WHERE full_name LIKE 'E2E %' AND phone = '+977 9800000000' AND email = 'e2e-suite@example.test';
DELETE FROM blog_posts WHERE slug = 'e2e-suite-post';
DELETE FROM blog_categories WHERE slug = 'e2e-suite-category';
-- Images uploaded by specs/images.spec.ts (title_text tag); assignments are restored by the spec itself.
DELETE FROM media_assets WHERE title_text LIKE 'e2e-img-%';
DROP TABLE IF EXISTS e2e_img_posts;

-- Doctors added by specs/cards.spec.ts (qualifications and schedules cascade).
DELETE FROM doctors WHERE slug LIKE 'e2e-card-%';
