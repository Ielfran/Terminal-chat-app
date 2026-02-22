import roomRepository from './room.repository.js';

export const createRoom = async (req, res) => {
    try {
        const room = await roomRepository.createRoom({
            ...req.body,
            createdBy: req.user.id  // You'd need auth middleware for this
        });
        res.status(201).json(room);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
};

export const getRooms = async (req, res) => {
    try {
        const rooms = await roomRepository.getAllRooms();
        res.json(rooms);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};
