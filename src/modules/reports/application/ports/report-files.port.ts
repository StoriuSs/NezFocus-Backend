/**
 * Where the copies of reported files are kept (D-259, D-264): the same
 * storage as messages and pictures, under `reports/<target id>/`.
 */
export interface ReportFilesPort {
    /** Copies a stored file; false when there is no file at `from` (gone meanwhile). */
    copy(from: string, to: string): Promise<boolean>
    /** Deletes a copy; one already gone is no error. */
    delete(key: string): Promise<void>
}

export const REPORT_FILES = Symbol('ReportFilesPort')
