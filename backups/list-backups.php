<?php
/**
 * قائمة النسخ الاحتياطية — إنشاء/تحميل/استعادة/رفع/حذف
 *
 * أعيد بناؤها في v6.4.1: الصفحة سقطت من المستودع لأن مجلد backups/ مستثنى
 * في .gitignore كبيانات تشغيل (ملفات SQL المُولّدة)، بينما هذه الصفحة كود
 * وليست بيانات — فأُعيد إدراجها مع استثناء صريح في .gitignore، وفحص
 * upgrade.php كان يبلغ عنها «ملف مفقود» منذ v4.9.75 لنفس السبب.
 * كل المنطق الثقيل في config/backup.php: createBackup/listBackups/
 * downloadBackup/restoreBackup/restoreFromUpload/deleteBackup.
 */
require_once __DIR__ . '/../includes/bootstrap.php';
require_once __DIR__ . '/../config/backup.php'; // createBackup/listBackups/restoreBackup/deleteBackup/downloadBackup
$page_title = t('nav_backup');
require_once __DIR__ . '/../includes/permissions.php';
requireAdmin();
requirePermission('backups.view');

// أنماط أسماء الملفات المسموحة — حصري لمنع أي اختراق مسارات
$BACKUP_NAME_RE = '/^backup_[0-9A-Za-z\-_.]+\.(sql|sql\.gz)$/';

$errors = [];
$success = '';

// ===== التنزيل قبل أي إخراج HTML (يُرسل الترويسات ويُنهي الطلب) =====
if ($_SERVER['REQUEST_METHOD'] === 'GET' && ($_GET['action'] ?? '') === 'download') {
    requirePermission('backups.view');
    $file = basename($_GET['file'] ?? '');
    if (!preg_match($BACKUP_NAME_RE, $file) || !AppCsrf::verify($_GET['csrf_token'] ?? '')) {
        http_response_code(403);
        exit('طلب تحميل غير صالح');
    }
    downloadBackup($file); // يُخرج الترويسات + readfile ثم exit
}

// ===== أفعال POST — كلها بـCSRF وصلاحيتها الخاصة، قبل إرسال أي محتوى =====
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    requireCSRF();
    $action = $_POST['action'] ?? '';

    if ($action === 'create') {
        try {
            requirePermission('backups.create');
            $desc = trim($_POST['description'] ?? '');
            $newFile = createBackup($desc);
            if (is_string($newFile) && $newFile !== '') {
                $success = 'أُنشئت النسخة الاحتياطية «' . htmlspecialchars($newFile) . '»';
            } else {
                $errors[] = 'فشل إنشاء النسخة الاحتياطية.';
            }
        } catch (\Throwable $e) {
            $errors[] = ErrorHandler::safeExceptionMessage($e, 'فشل إنشاء النسخة الاحتياطية.');
        }
    } elseif ($action === 'delete') {
        try {
            requirePermission('backups.delete');
            $file = basename($_POST['file'] ?? '');
            if (!preg_match($BACKUP_NAME_RE, $file)) throw new RuntimeException('اسم الملف غير صالح');
            deleteBackup($file);
            $success = 'حُذفت النسخة الاحتياطية «' . htmlspecialchars($file) . '»';
        } catch (\Throwable $e) {
            $errors[] = ErrorHandler::safeExceptionMessage($e, 'فشل حذف النسخة الاحتياطية.');
        }
    } elseif ($action === 'restore') {
        try {
            requirePermission('backups.restore');
            $file = basename($_POST['file'] ?? '');
            if (!preg_match($BACKUP_NAME_RE, $file)) throw new RuntimeException('اسم الملف غير صالح');
            $res = restoreBackup($file);
            $done = (int)($res['executed'] ?? 0);
            $failed = count($res['errors'] ?? []);
            if ($failed > 0) {
                $success = 'استُعيدت «' . htmlspecialchars($file) . '»: ' . $done . ' أمرًا ناجحًا و' . $failed . ' بأخطاء (التفاصيل في سجل الأخطاء)';
            } else {
                $success = 'استُعيدت «' . htmlspecialchars($file) . '» كاملة: ' . $done . ' أمر SQL';
            }
        } catch (\Throwable $e) {
            $errors[] = ErrorHandler::safeExceptionMessage($e, 'فشلت الاستعادة.');
        }
    } elseif ($action === 'restore_upload') {
        try {
            requirePermission('backups.restore');
            if (empty($_FILES['backup_file']['tmp_name']) || !is_uploaded_file($_FILES['backup_file']['tmp_name'])) {
                throw new RuntimeException('لم يُرفع أي ملف');
            }
            $res = restoreFromUpload($_FILES['backup_file']['tmp_name'], $_FILES['backup_file']['name'] ?? '');
            $done = (int)($res['executed'] ?? 0);
            $success = 'استُعيد الملف المرفوع: ' . $done . ' أمر SQL';
        } catch (\Throwable $e) {
            $errors[] = ErrorHandler::safeExceptionMessage($e, 'فشلت استعادة الملف المرفوع.');
        }
    }
}

require_once __DIR__ . '/../includes/header.php';

$backups = [];
$listError = '';
try {
    $backups = listBackups();
} catch (\Throwable $e) {
    $listError = ErrorHandler::safeExceptionMessage($e, 'تعذر قراءة مجلد النسخ الاحتياطية.');
}
$dlToken = AppCsrf::generateToken();
?>
<div class="container">
    <div class="page-header">
        <h1>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
                <polyline points="17 8 12 3 7 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <?php echo t('nav_backup'); ?>
        </h1>
    </div>

    <?php if ($success): ?>
        <div class="alert alert-success"><?php echo $success; ?></div>
    <?php endif; ?>
    <?php foreach ($errors as $err): ?>
        <div class="alert alert-error"><?php echo htmlspecialchars($err); ?></div>
    <?php endforeach; ?>

    <!-- إنشاء نسخة جديدة + استعادة من ملف مرفوع -->
    <div class="card" style="margin-bottom:1rem;">
        <div class="card-header">
            <h2>🛠️ إنشاء واستعادة</h2>
        </div>
        <div class="card-body">
            <?php if (hasPermission('backups.create')): ?>
            <form method="post" style="display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; margin-bottom:.75rem;">
                <?php echo csrfField(); ?>
                <input type="hidden" name="action" value="create">
                <input type="text" name="description" placeholder="وصف النسخة (اختياري)"
                       style="flex:1; min-width:200px; padding:.45rem .6rem; border:1px solid #d1d5db; border-radius:.375rem;">
                <button type="submit" class="btn btn-primary">➕ إنشاء نسخة الآن</button>
            </form>
            <?php endif; ?>
            <?php if (hasPermission('backups.restore')): ?>
            <form method="post" enctype="multipart/form-data" style="display:flex; flex-wrap:wrap; gap:.5rem; align-items:center;">
                <?php echo csrfField(); ?>
                <input type="hidden" name="action" value="restore_upload">
                <input type="file" name="backup_file" accept=".sql,.gz"
                       style="flex:1; min-width:200px; padding:.35rem .5rem;">
                <button type="submit" class="btn btn-secondary">⬆️ استعادة من ملف مرفوع</button>
            </form>
            <p class="text-muted" style="font-size:.8rem; margin-top:.4rem;">
                ⚠️ الاستعادة تنفّذ أوامر SQL على قاعدة البيانات الحالية — تأكد من النسخة قبل الاستعادة.
                يُسمح بملفات .sql و .sql.gz فقط.
            </p>
            <?php endif; ?>
        </div>
    </div>

    <!-- قائمة النسخ -->
    <div class="card">
        <div class="card-header">
            <h2>📦 النسخ الاحتياطية (<?php echo count($backups); ?>)</h2>
        </div>
        <div class="card-body">
            <?php if ($listError): ?>
                <div class="alert alert-error"><?php echo htmlspecialchars($listError); ?></div>
            <?php elseif (empty($backups)): ?>
                <p class="text-muted" style="text-align:center; padding:1rem;">
                    لا نسخ احتياطية بعد — أنشئ أول نسخة من الزر أعلاه، أو انتظر النسخ الآلي (cron/auto-backup.php).
                </p>
            <?php else: ?>
            <div class="table-responsive">
            <table>
                <thead>
                    <tr>
                        <th>الملف</th>
                        <th>الحجم</th>
                        <th>التاريخ</th>
                        <th>الوصف</th>
                        <th>الضغط</th>
                        <th>أفعال</th>
                    </tr>
                </thead>
                <tbody>
                    <?php foreach ($backups as $b): ?>
                    <tr>
                        <td style="font-family:monospace; font-size:.82rem;">
                            <?php echo htmlspecialchars($b['filename']); ?>
                            <?php if (!empty($b['app_version'])): ?>
                                <span class="text-muted">(v<?php echo htmlspecialchars($b['app_version']); ?>)</span>
                            <?php endif; ?>
                        </td>
                        <td><?php echo formatBackupSize((int)$b['filesize']); ?></td>
                        <td><?php echo htmlspecialchars($b['created_at']); ?></td>
                        <td><?php echo htmlspecialchars($b['description'] ?: '—'); ?></td>
                        <td><?php echo ($b['compression'] ?? 'none') === 'gzip' ? 'gzip' : 'بدون'; ?></td>
                        <td style="white-space:nowrap;">
                            <a class="btn btn-sm btn-secondary"
                               href="?action=download&amp;file=<?php echo urlencode($b['filename']); ?>&amp;csrf_token=<?php echo urlencode($dlToken); ?>">⬇️ تحميل</a>
                            <?php if (hasPermission('backups.restore')): ?>
                            <form method="post" style="display:inline;" onsubmit="return confirm('استعادة هذه النسخة فوق البيانات الحالية؟');">
                                <?php echo csrfField(); ?>
                                <input type="hidden" name="action" value="restore">
                                <input type="hidden" name="file" value="<?php echo htmlspecialchars($b['filename']); ?>">
                                <button type="submit" class="btn btn-sm btn-primary">♻️ استعادة</button>
                            </form>
                            <?php endif; ?>
                            <?php if (hasPermission('backups.delete')): ?>
                            <form method="post" style="display:inline;" onsubmit="return confirm('حذف هذه النسخة نهائيًا؟');">
                                <?php echo csrfField(); ?>
                                <input type="hidden" name="action" value="delete">
                                <input type="hidden" name="file" value="<?php echo htmlspecialchars($b['filename']); ?>">
                                <button type="submit" class="btn btn-sm btn-danger">🗑️ حذف</button>
                            </form>
                            <?php endif; ?>
                        </td>
                    </tr>
                    <?php endforeach; ?>
                </tbody>
            </table>
            </div>
            <?php endif; ?>
        </div>
    </div>
</div>

<?php require_once __DIR__ . '/../includes/footer.php'; ?>
