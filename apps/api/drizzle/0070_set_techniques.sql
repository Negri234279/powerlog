ALTER TABLE "mesocycle_day_sets" ADD COLUMN "technique" jsonb;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD COLUMN "technique" jsonb;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD COLUMN "extra_volume_kg" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD COLUMN "extra_reps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workout_template_sets" ADD COLUMN "technique" jsonb;