import { Injectable } from '@nestjs/common'
import { ERROR_TYPES } from '@/shared/constants'
import { CustomException } from '@/shared/presentation/exceptions'
import { UploadService } from '@/shared/infrastructure/storage/upload.service'
import { ReportFilesPort } from '../../application/ports'

/** The copies of reported files, in the storage under UploadService (S3, D-165), as messaging's AttachmentStorage. */
@Injectable()
export class ReportFiles implements ReportFilesPort {
    constructor(private readonly uploads: UploadService) {}

    async copy(from: string, to: string): Promise<boolean> {
        try {
            await this.uploads.copyFile(from, to)
            return true
        } catch (error) {
            if (error instanceof CustomException && error.type === ERROR_TYPES.UPLOAD_FILE_NOT_FOUND) return false
            throw error
        }
    }

    delete(key: string): Promise<void> {
        return this.uploads.deleteFile(key)
    }
}
