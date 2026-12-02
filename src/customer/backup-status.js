// Public copy: backups (a daily SQLite copy plus an encrypted off-site copy) run only in the
// production service, so the status badge renders nothing here. Same exports as production.
export const renderBackupStatus = () => ''
export const loadBackupStatus = async () => ({ configured: false })
