import { and, eq } from "drizzle-orm";
import { db, mcpIdempotencyKey } from "@/db";

type KeyRef = { userId: string; toolName: string; key: string };

export async function findIdempotentResult(ref: KeyRef) {
  const [row] = await db
    .select({
      argsHash: mcpIdempotencyKey.argsHash,
      result: mcpIdempotencyKey.result,
    })
    .from(mcpIdempotencyKey)
    .where(
      and(
        eq(mcpIdempotencyKey.userId, ref.userId),
        eq(mcpIdempotencyKey.toolName, ref.toolName),
        eq(mcpIdempotencyKey.key, ref.key),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function saveIdempotentResult(
  ref: KeyRef & { argsHash: string; result: unknown },
): Promise<void> {
  await db.insert(mcpIdempotencyKey).values(ref).onConflictDoNothing();
}
