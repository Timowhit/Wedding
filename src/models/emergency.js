import db from './db.js';

const FIELDS = Object.freeze([
    'venue_contact',
    'venue_phone',
    'venue_address',
    'hospital_name',
    'hospital_phone',
    'hospital_address',
    'notes'
]);

/**
 * The wedding's emergency information, or null when none was ever saved.
 * @param {string} weddingId
 * @returns {Promise<{venue_contact: string|null, venue_phone: string|null, venue_address: string|null, hospital_name: string|null, hospital_phone: string|null, hospital_address: string|null, notes: string|null}|null>}
 */
const findEmergencyInfo = async (weddingId) => {
    const result = await db.query(`SELECT ${FIELDS.join(', ')} FROM emergency_info WHERE wedding_id = $1;`, [
        weddingId
    ]);
    return result.rows[0] ?? null;
};

/**
 * Saves the wedding's emergency information, replacing what was there.
 * @param {string} weddingId
 * @param {{venueContact: string|null, venuePhone: string|null, venueAddress: string|null, hospitalName: string|null, hospitalPhone: string|null, hospitalAddress: string|null, notes: string|null}} info
 *        Already validated.
 * @returns {Promise<void>}
 */
const saveEmergencyInfo = async (weddingId, info) => {
    await db.query(
        `INSERT INTO emergency_info (wedding_id, ${FIELDS.join(', ')}, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (wedding_id) DO UPDATE SET
             venue_contact = EXCLUDED.venue_contact, venue_phone = EXCLUDED.venue_phone,
             venue_address = EXCLUDED.venue_address, hospital_name = EXCLUDED.hospital_name,
             hospital_phone = EXCLUDED.hospital_phone, hospital_address = EXCLUDED.hospital_address,
             notes = EXCLUDED.notes, updated_at = NOW();`,
        [
            weddingId,
            info.venueContact,
            info.venuePhone,
            info.venueAddress,
            info.hospitalName,
            info.hospitalPhone,
            info.hospitalAddress,
            info.notes
        ]
    );
};

export { findEmergencyInfo, saveEmergencyInfo, FIELDS as EMERGENCY_FIELDS };
