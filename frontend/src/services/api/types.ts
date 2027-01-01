export interface DeleteResult {
  success: boolean;
  error?: string;
}

export interface BulkDeleteResult {
  success: boolean;
  deletedCount: number;
  errors: string[];
}
