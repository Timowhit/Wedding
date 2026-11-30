import db from './db.js';

/**
 * The wedding's hotel blocks, by booking deadline, each with the guests staying there.
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>} Each with `guests`: [{id, name}].
 */
const findHotelBlocks = async (weddingId) => {
    const [blocks, guests] = await Promise.all([
        db.query(
            `SELECT id, name, address, rooms, booking_code, booking_url, to_char(book_by, 'YYYY-MM-DD') AS book_by, notes
             FROM hotel_blocks WHERE wedding_id = $1
             ORDER BY book_by NULLS LAST, LOWER(name), id;`,
            [weddingId]
        ),
        db.query(
            `SELECT id, name, hotel_block_id FROM guests
             WHERE wedding_id = $1 AND hotel_block_id IS NOT NULL ORDER BY LOWER(name), id;`,
            [weddingId]
        )
    ]);
    return blocks.rows.map((block) => ({
        ...block,
        guests: guests.rows.filter((guest) => guest.hotel_block_id === block.id).map(({ id, name }) => ({ id, name }))
    }));
};

/**
 * Adds a room block.
 * @param {string} weddingId
 * @param {{name: string, address: string|null, rooms: number|null, bookingCode: string|null, bookingUrl: string|null, bookBy: string|null, notes: string|null}} block
 *        Already validated.
 * @returns {Promise<{id: string, name: string}>}
 */
const createHotelBlock = async (weddingId, block) => {
    const result = await db.query(
        `INSERT INTO hotel_blocks (wedding_id, name, address, rooms, booking_code, booking_url, book_by, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, name;`,
        [
            weddingId,
            block.name,
            block.address,
            block.rooms,
            block.bookingCode,
            block.bookingUrl,
            block.bookBy,
            block.notes
        ]
    );
    return result.rows[0];
};

/**
 * Deletes a block, if it belongs to the wedding; its guests stay on the list with no hotel.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<boolean>}
 */
const deleteHotelBlock = async (id, weddingId) => {
    const result = await db.query('DELETE FROM hotel_blocks WHERE id = $1 AND wedding_id = $2;', [id, weddingId]);
    return result.rowCount > 0;
};

/**
 * Puts a guest in a block, or takes them out (blockId null). Both must belong to the wedding.
 * @param {string} guestId
 * @param {string|null} blockId
 * @param {string} weddingId
 * @returns {Promise<{id: string, name: string}|null>} The guest, or null when either is not in the wedding.
 */
const setGuestHotel = async (guestId, blockId, weddingId) => {
    const result = await db.query(
        `UPDATE guests SET hotel_block_id = $2
         WHERE id = $1 AND wedding_id = $3
           AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM hotel_blocks WHERE id = $2 AND wedding_id = $3))
         RETURNING id, name;`,
        [guestId, blockId, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * Guests not staying in any block, for the "add a guest" picker.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
const findGuestsWithoutHotel = async (weddingId) => {
    const result = await db.query(
        'SELECT id, name FROM guests WHERE wedding_id = $1 AND hotel_block_id IS NULL ORDER BY LOWER(name), id;',
        [weddingId]
    );
    return result.rows;
};

export { findHotelBlocks, createHotelBlock, deleteHotelBlock, setGuestHotel, findGuestsWithoutHotel };
