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
 * One block of the wedding, as stored.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findHotelBlock = async (id, weddingId) => {
    const result = await db.query(
        `SELECT id, name, address, rooms, booking_code, booking_url, to_char(book_by, 'YYYY-MM-DD') AS book_by, notes
         FROM hotel_blocks WHERE id = $1 AND wedding_id = $2;`,
        [id, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * Replaces a block's details, if it belongs to the wedding; its guests stay in it.
 * @param {string} id
 * @param {string} weddingId
 * @param {Object} block - As for createHotelBlock.
 * @returns {Promise<{id: string, name: string}|null>}
 */
const updateHotelBlock = async (id, weddingId, block) => {
    const result = await db.query(
        `UPDATE hotel_blocks
         SET name = $3, address = $4, rooms = $5, booking_code = $6, booking_url = $7, book_by = $8, notes = $9
         WHERE id = $1 AND wedding_id = $2 RETURNING id, name;`,
        [
            id,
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
    return result.rows[0] ?? null;
};

/**
 * Deletes a block, if it belongs to the wedding; its guests stay on the list with no hotel.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<string|null>} The deleted row's name (for the activity log), or null when it is not in this wedding.
 */
const deleteHotelBlock = async (id, weddingId) => {
    const result = await db.query('DELETE FROM hotel_blocks WHERE id = $1 AND wedding_id = $2 RETURNING name;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.name ?? null;
};

/**
 * Puts a guest in a block. Both must belong to the wedding.
 * @param {string} guestId
 * @param {string} blockId
 * @param {string} weddingId
 * @returns {Promise<{id: string, name: string}|null>} The guest, or null when either is not in the wedding.
 */
const setGuestHotel = async (guestId, blockId, weddingId) => {
    const result = await db.query(
        `UPDATE guests SET hotel_block_id = $2
         WHERE id = $1 AND wedding_id = $3
           AND EXISTS (SELECT 1 FROM hotel_blocks WHERE id = $2 AND wedding_id = $3)
         RETURNING id, name;`,
        [guestId, blockId, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * Takes a guest out of a block, only if they are in that one (an old page can't undo a move).
 * @param {string} guestId
 * @param {string} blockId
 * @param {string} weddingId
 * @returns {Promise<{id: string, name: string}|null>}
 */
const removeGuestFromHotel = async (guestId, blockId, weddingId) => {
    const result = await db.query(
        `UPDATE guests SET hotel_block_id = NULL
         WHERE id = $1 AND hotel_block_id = $2 AND wedding_id = $3 RETURNING id, name;`,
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

export {
    findHotelBlocks,
    findHotelBlock,
    createHotelBlock,
    updateHotelBlock,
    deleteHotelBlock,
    setGuestHotel,
    removeGuestFromHotel,
    findGuestsWithoutHotel
};
