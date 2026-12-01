-- The inbox items of reports (REQ-NOTIF-01, D-112, D-113). A migration of its
-- own: Postgres cannot use a value added to an enum in the transaction that
-- added it, and 20261201100000_reports names them in its check.
ALTER TYPE "NotificationType" ADD VALUE 'reports_pending';
ALTER TYPE "NotificationType" ADD VALUE 'report_reviewed';
