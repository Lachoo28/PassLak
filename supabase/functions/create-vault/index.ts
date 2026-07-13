import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders },
  });
}

async function hashValue(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function getUser(req: Request, supabase: ReturnType<typeof createClient>) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return null;
  }

  const token = authHeader.replace("Bearer ", "");
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return null;
  }

  return data.user;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return jsonResponse(204, null);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(500, { error: "Missing Supabase environment variables" });
    }

    const body = await req.json();
    const { vaultName, questions, patternHash, encryptedSecret } = body as {
      vaultName: string;
      questions: Array<{ question: string; answers: string[]; correctAnswer: string; correctAnswerHash?: string }>;
      patternHash: string;
      encryptedSecret: string;
    };

    if (!vaultName || !questions?.length || !patternHash || !encryptedSecret) {
      return jsonResponse(400, { error: "Invalid payload" });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const user = await getUser(req, supabase);
    if (!user?.id) {
      return jsonResponse(401, { error: "Unauthorized" });
    }

    const { data: vault, error: vaultError } = await supabase
      .from("vaults")
      .insert({
        user_id: user.id,
        vault_name: vaultName,
        pattern_hash: patternHash,
        encrypted_secret: encryptedSecret,
        failed_attempts: 0,
        lockout_until: null,
      })
      .select("id")
      .single();

    if (vaultError || !vault) {
      return jsonResponse(400, { error: vaultError?.message ?? "Unable to create vault" });
    }

    const normalizedQuestions = await Promise.all(
      questions.map(async (question, index) => ({
        vault_id: vault.id,
        question_text: question.question,
        options: question.answers,
        correct_option_hash: await hashValue(question.correctAnswerHash ?? question.correctAnswer),
        order_index: index + 1,
      }))
    );

    const { error: questionsError } = await supabase
      .from("security_questions")
      .insert(normalizedQuestions);

    if (questionsError) {
      return jsonResponse(400, { error: questionsError.message });
    }

    return jsonResponse(200, { ok: true, vaultId: vault.id });
  } catch (error) {
    return jsonResponse(500, { error: error instanceof Error ? error.message : "Unknown error" });
  }
});
