import { findUpcomingAppointments } from '../models/appointments.js';
import { findScheduleItems } from '../models/schedule.js';
import { findVendor } from '../models/vendors.js';
import { findMembers } from '../models/weddings.js';
import { daysUntil } from '../utils/format.js';
import { weddingNow, weddingToday } from '../utils/today.js';

// The next few appointments the vendor is part of; /appointments has the rest.
const HOME_APPOINTMENTS = 3;

/**
 * GET / for a vendor member: the wedding, who runs it (names only, no emails), and links to the
 * pages a vendor may open. Nothing about guests, money or tasks.
 */
const showVendorHome = async (req, res, next) => {
    const vendorId = req.wedding.vendor_id;
    const [vendor, members, appointments, schedule] = await Promise.all([
        findVendor(vendorId, req.wedding.id),
        findMembers(req.wedding.id),
        findUpcomingAppointments(req.wedding.id, weddingNow(req.wedding), HOME_APPOINTMENTS, vendorId),
        findScheduleItems(req.wedding.id)
    ]);
    if (!vendor) return next();
    res.render('vendor-home', {
        title: req.wedding.name,
        vendor,
        hosts: members
            .filter((member) => ['owner', 'client', 'editor'].includes(member.role))
            .map((member) => member.display_name || req.t('vendorHome.someone')),
        appointments,
        times: schedule.filter((item) => item.vendor_id === vendorId),
        daysLeft: daysUntil(req.wedding.wedding_date, weddingToday(req.wedding))
    });
};

export { showVendorHome };
