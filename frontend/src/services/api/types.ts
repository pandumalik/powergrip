/** Result of a single delete call: server-side refusals are reported, not thrown. */
export interface DeleteResult {
  success: boolean;
  error?: string;
}

export interface BulkDeleteResult {
  success: boolean;
  deletedCount: number;
  errors: string[];
}
