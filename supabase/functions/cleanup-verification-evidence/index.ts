import { createClient } from "npm:@supabase/supabase-js@2";

const bucket = "verification-evidence";

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const expectedSecret = Deno.env.get("VERIFICATION_CLEANUP_SECRET");
  if (!expectedSecret || request.headers.get("x-cleanup-secret") !== expectedSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Missing Supabase cleanup function configuration.");
    return new Response("Cleanup is not configured", { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const { data: expired, error: queryError } = await supabase
    .from("verification_requests")
    .select("id, evidence_path")
    .not("delete_after", "is", null)
    .lte("delete_after", new Date().toISOString())
    .limit(100);

  if (queryError) {
    console.error("Could not load expired verification evidence:", queryError);
    return new Response("Could not load expired evidence", { status: 500 });
  }

  let deleted = 0;
  for (const requestRow of expired || []) {
    const { error: storageError } = await supabase.storage
      .from(bucket)
      .remove([requestRow.evidence_path]);
    if (storageError) {
      console.error(`Could not delete evidence for request ${requestRow.id}:`, storageError);
      return new Response("Could not delete expired evidence", { status: 500 });
    }

    const { error: rowError } = await supabase
      .from("verification_requests")
      .delete()
      .eq("id", requestRow.id);
    if (rowError) {
      console.error(`Could not delete expired request ${requestRow.id}:`, rowError);
      return new Response("Could not delete expired request metadata", { status: 500 });
    }
    deleted += 1;
  }

  return Response.json({ deleted });
});
