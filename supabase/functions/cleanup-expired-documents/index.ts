import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (req) => {
  const authHeader = req.headers.get('Authorization');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');

  if (!serviceKey || !supabaseUrl || authHeader !== `Bearer ${serviceKey}`) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const { data: expired, error } = await supabase.rpc('get_expired_job_paths', { batch_limit: 100 });

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  let deletedFiles = 0;
  let purgedJobs = 0;

  for (const row of expired ?? []) {
    const paths: string[] = (row.paths ?? []).filter(Boolean);
    if (paths.length > 0) {
      await supabase.storage.from('print-documents').remove(paths);
      deletedFiles += paths.length;
    }

    await supabase
      .from('print_jobs')
      .update({
        original_file_path: null,
        processed_file_path: null,
        preview_path: null,
      })
      .eq('id', row.job_id);

    await supabase
      .from('print_job_files')
      .update({ processed_path: null })
      .eq('job_id', row.job_id);

    purgedJobs += 1;
  }

  return new Response(JSON.stringify({ purgedJobs, deletedFiles }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
