// Vercel deploys every push to main, so the schema has to ship with that build.
// A failed migration fails the build and leaves the previous release serving.
// Other builds are skipped because they can point at the production database.
if (process.env.VERCEL_ENV === "production") {
  await import("./migrate.ts");
} else {
  console.log("Skipping database migration: this is not a Vercel production build.");
}
