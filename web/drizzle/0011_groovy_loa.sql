-- D75: search vectors become 512 numbers at half precision. Old 1,024-number vectors cannot be
-- converted, so they are removed and the last 90 days of mail is indexed again by the job.
DELETE FROM "embeddings";--> statement-breakpoint
ALTER TABLE "embeddings" ALTER COLUMN "embedding" SET DATA TYPE halfvec(512);--> statement-breakpoint
UPDATE "messages" SET "indexed_at" = NULL WHERE "sent_at" >= now() - interval '90 days';
