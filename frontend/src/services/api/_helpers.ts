import { errorMessage } from '../http';
import type { BulkDeleteResult, DeleteResult } from './types';

/** Runs a delete call and converts a thrown ApiError into a DeleteResult. */
export async function toDeleteResult(call: () => Promise<unknown>): Promise<DeleteResult> {
  try {
    await call();
    return { success: true };
  } catch (err) {
    return { success: false, error: errorMessage(err, 'Delete failed') };
  }
}

/** Deletes each id sequentially and aggregates server-reported failures. */
export async function deleteMany(
  ids: string[],
  deleteOne: (id: string) => Promise<DeleteResult>,
): Promise<BulkDeleteResult> {
  let deletedCount = 0;
  const errors: string[] = [];
  for (const id of ids) {
    const res = await deleteOne(id);
    if (res.success) deletedCount++;
    else if (res.error) errors.push(res.error);
  }
  return { success: errors.length === 0, deletedCount, errors };
}

export const enc = encodeURIComponent;
