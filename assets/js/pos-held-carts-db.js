/**
 * pos-held-carts-db.js
 * تجاوز (override) دوال الطلبات المعلقة — نقل من localStorage إلى قاعدة البيانات
 * يُحمَّل بعد السكربت الرئيسي في pos.php — نفس جدول held_carts الذي يستخدمه التطبيق
 * (api/pos-held-carts.php) — السلة المعلقة في الويب تظهر في التطبيق والعكس.
 *
 * v6.4.0:
 *   - حفظ discountType/discountValue مع السلة (مثل v6.1.6 W11) لاسترجاع خصم النسبة بدقة
 *   - استعادة نوع وقيمة الخصم + setDiscountType عند الاسترجاع
 *   - ترحيل تلقائي لمرة واحدة: السلات القديمة في localStorage تُرسل إلى الخادم
 *     ثم يُنظَّف المفتاح (بدل حذفها الصامت)
 *   - تحديث القائمة من الخادم عند كل فتح لنافذة الطلبات المعلقة (مزامنة حية مع التطبيق)
 *   - تراجع العداد عند فشل التعليق
 */

(function() {
    'use strict';

    var API_URL = POS_BASE_URL + '/api/pos-held-carts.php';

    // النسخة الأصلية من عرض النافذة — نستدعيها بعد جلب البيانات الطازجة
    var origShowHeldCarts = showHeldCarts;

    /** POST مساعد — الإجراء يمر في ?action= (الخادم يقرأه من $_GET) */
    function postApi(action, body) {
        return fetch(API_URL + '?action=' + action, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function(res) { return res.json(); });
    }

    /** بناء جسم السلة المرسل — نفس حقول holdCart الأصلية بالضبط */
    function buildCartPayload(id) {
        var now = new Date();
        var subtotal = cart.reduce(function(sum, item) { return sum + (item.price * item.quantity); }, 0);
        var tax = POS_TAX_ENABLED ? subtotal * (POS_TAX_RATE / 100) : 0;
        var total = subtotal + tax - discount;

        return {
            id: id,
            items: JSON.parse(JSON.stringify(cart)),
            discount: discount,
            discountType: discountType,
            discountValue: discountValue,
            subtotal: subtotal,
            tax: tax,
            total: total,
            time: now.toLocaleTimeString('ar-MA', { hour: '2-digit', minute: '2-digit' }),
            date: now.toLocaleDateString('ar-MA', { day: '2-digit', month: '2-digit', year: 'numeric' }),
            timestamp: now.getTime(),
            itemCount: cart.reduce(function(sum, item) { return sum + item.quantity; }, 0)
        };
    }

    // === تعليق الطلب (override) — يحفظ في قاعدة البيانات ===
    holdCart = function() {
        if (cart.length === 0) return;

        heldCartCounter++;
        var cartPayload = buildCartPayload(heldCartCounter);

        postApi('save', { csrf_token: POS_CSRF, cart_data: cartPayload })
            .then(function(data) {
                if (data.success) {
                    cartPayload.db_id = data.db_id;
                    cartPayload.cart_id = data.cart_id;
                    heldCarts.push(cartPayload); // الأقدم أولاً — نفس ترتيب القائمة الأصلية
                    clearCart();
                    updateHeldCartsBadge();
                    App.toast('تم تعليق الطلب رقم #' + cartPayload.id, 'info');
                } else {
                    heldCartCounter--; // فشل الحفظ — إرجاع الرقم
                    App.toast(data.message || 'فشل تعليق الطلب', 'error');
                }
            })
            .catch(function() {
                heldCartCounter--;
                App.toast('خطأ في الاتصال بالخادم — لم يُحفظ التعليق', 'error');
            });
    };

    // === جلب الطلبات المعلقة من قاعدة البيانات (override) ===
    // اسم الدالة كما هو ليُستدعى من تهيئة pages-pos.js على DOMContentLoaded
    loadHeldCartsFromStorage = function() {
        fetch(API_URL + '?action=list')
            .then(function(res) { return res.json(); })
            .then(function(data) {
                if (data.success && data.carts) {
                    // الأقدم أولاً — كما كان ترتيب localStorage
                    heldCarts = data.carts.reverse();
                    var maxId = 0;
                    heldCarts.forEach(function(h) { if (h.id > maxId) maxId = h.id; });
                    if (maxId > heldCartCounter) heldCartCounter = maxId;
                } else {
                    heldCarts = [];
                }
                updateHeldCartsBadge();
            })
            .catch(function() {
                // الخادم غير متاح — نُبقي القائمة الحالية كما هي
                updateHeldCartsBadge();
            });
    };

    // === حفظ محلي — لم يعد مطلوباً (المخزن هو قاعدة البيانات) ===
    saveHeldCartsToStorage = function() {};

    // === فتح نافذة الطلبات المعلقة (override) — جلب طازج ثم العرض ===
    // يجعل سلات التطبيق تظهر فوراً دون إعادة تحميل الصفحة
    showHeldCarts = function() {
        fetch(API_URL + '?action=list')
            .then(function(res) { return res.json(); })
            .then(function(data) {
                if (data.success && data.carts) {
                    heldCarts = data.carts.reverse();
                    var maxId = 0;
                    heldCarts.forEach(function(h) { if (h.id > maxId) maxId = h.id; });
                    if (maxId > heldCartCounter) heldCartCounter = maxId;
                    updateHeldCartsBadge();
                }
            })
            .catch(function() {})
            .then(function() { origShowHeldCarts(); });
    };

    // === استعادة طلب معلق (override) ===
    restoreHeldCart = function(index) {
        if (index < 0 || index >= heldCarts.length) return;

        var held = heldCarts[index];

        if (cart.length > 0) {
            showConfirmDialog(
                'warning',
                'السلة غير فارغة',
                'السلة الحالية تحتوي على ' + cart.reduce(function(s, i) { return s + i.quantity; }, 0) + ' منتج. هل تريد استبدالها بالطلب المعلق #' + held.id + '؟',
                'استبدال',
                function() { doRestoreHeldCart(index); }
            );
        } else {
            doRestoreHeldCart(index);
        }
    };

    // === تنفيذ الاستعادة (override) — بنفس منطق v6.1.6 (W11) بالضبط ===
    doRestoreHeldCart = function(index) {
        var held = heldCarts[index];
        if (!held) return;

        // استعادة السلة + نوع وقيمة خصم السلة
        cart = JSON.parse(JSON.stringify(held.items));
        discount = held.discount || 0;
        discountType = held.discountType || 'amount';
        discountValue = (held.discountValue != null) ? held.discountValue : 0;

        // حذف الطلب من قاعدة البيانات — الاستعادة تستمر حتى لو فشل الحذف
        var dbId = held.db_id;
        fetch(API_URL + '?action=delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ csrf_token: POS_CSRF, db_id: dbId })
        }).catch(function() {}).then(function() {
            var idx = heldCarts.findIndex(function(h) { return h.db_id === dbId; });
            if (idx !== -1) heldCarts.splice(idx, 1);
            updateHeldCartsBadge();
        });

        // إغلاق النافذة وتحديث الواجهة فوراً — لا ننتظر الحذف
        document.getElementById('heldOverlay').style.display = 'none';

        if (discount > 0) {
            document.getElementById('discountValue').value = discountValue;
            setDiscountType(discountType);
            document.getElementById('discountRow').style.display = 'flex';
            document.getElementById('discountAmount').textContent = '-' + discount.toFixed(2);
        }

        renderCart();

        // في الهاتف، انتقل تلقائياً لتبويب السلة
        if (window.innerWidth <= 768) {
            switchMobileTab('cart');
        }

        App.toast('تم استعادة الطلب المعلق #' + held.id, 'success');
    };

    // === حذف طلب معلق واحد (override) ===
    deleteHeldCart = function(index) {
        if (index < 0 || index >= heldCarts.length) return;

        var held = heldCarts[index];
        showConfirmDialog(
            'danger',
            'حذف الطلب المعلق',
            'هل أنت متأكد من حذف الطلب المعلق #' + held.id + '؟ لا يمكن التراجع عن هذا الإجراء.',
            'حذف',
            function() {
                postApi('delete', { csrf_token: POS_CSRF, db_id: held.db_id })
                    .then(function(data) {
                        if (data.success) {
                            var idx = heldCarts.findIndex(function(h) { return h.db_id === held.db_id; });
                            if (idx !== -1) heldCarts.splice(idx, 1);
                            updateHeldCartsBadge();
                            showHeldCarts(); // يجلب الطازج ويعرض
                            App.toast('تم حذف الطلب المعلق', 'info');
                        } else {
                            App.toast(data.message || 'فشل الحذف', 'error');
                        }
                    })
                    .catch(function() {
                        App.toast('خطأ في الاتصال بالخادم', 'error');
                    });
            }
        );
    };

    // === حذف كل الطلبات المعلقة (override) ===
    deleteAllHeldCarts = function() {
        if (heldCarts.length === 0) return;

        showConfirmDialog(
            'danger',
            'حذف جميع الطلبات المعلقة',
            'هل أنت متأكد من حذف جميع الطلبات المعلقة (' + heldCarts.length + ' طلب)؟ لا يمكن التراجع عن هذا الإجراء.',
            'حذف الكل',
            function() {
                postApi('delete_all', { csrf_token: POS_CSRF })
                    .then(function(data) {
                        if (data.success) {
                            heldCarts = [];
                            updateHeldCartsBadge();
                            showHeldCarts();
                            App.toast('تم حذف جميع الطلبات المعلقة', 'info');
                        } else {
                            App.toast(data.message || 'فشل الحذف', 'error');
                        }
                    })
                    .catch(function() {
                        App.toast('خطأ في الاتصال بالخادم', 'error');
                    });
            }
        );
    };

    // === ترحيل تلقائي لمرة واحدة: سلات localStorage القديمة → قاعدة البيانات ===
    // عند نجاح الترحيل يُنظَّف مفتاح localStorage؛ عند الفشل يبقى وتعاد المحاولة لاحقاً
    (function migrateOldLocalCarts() {
        var raw = null;
        try { raw = localStorage.getItem('pos_heldCarts'); } catch (e) {}
        if (!raw) return;

        var oldCarts = null;
        try { oldCarts = JSON.parse(raw); } catch (e) { oldCarts = null; }
        if (!oldCarts || !oldCarts.length) {
            try {
                localStorage.removeItem('pos_heldCarts');
                localStorage.removeItem('pos_heldCartCounter');
            } catch (e) {}
            return;
        }

        var chain = Promise.resolve();
        oldCarts.forEach(function(h) {
            if (!h || !h.items || !h.items.length) return;
            var payload = {
                id: h.id || 0,
                items: h.items,
                discount: h.discount || 0,
                discountType: h.discountType || 'amount',
                discountValue: (h.discountValue != null) ? h.discountValue : (h.discount || 0),
                subtotal: h.subtotal || 0,
                tax: h.tax || 0,
                total: h.total || 0,
                time: h.time || '',
                date: h.date || '',
                timestamp: h.timestamp || Date.now(),
                itemCount: h.itemCount || h.items.reduce(function(s, i) { return s + (i.quantity || 0); }, 0)
            };
            chain = chain.then(function() {
                return postApi('save', { csrf_token: POS_CSRF, cart_data: payload });
            });
        });

        chain
            .then(function() {
                try {
                    localStorage.removeItem('pos_heldCarts');
                    localStorage.removeItem('pos_heldCartCounter');
                } catch (e) {}
                // تحديث القائمة والعداد بعد الترحيل
                if (typeof loadHeldCartsFromStorage === 'function') loadHeldCartsFromStorage();
            })
            .catch(function() {
                // الخادم غير متاح — تبقى السلات في localStorage وتُرحَّل في تحميل قادم
            });
    })();

})();
