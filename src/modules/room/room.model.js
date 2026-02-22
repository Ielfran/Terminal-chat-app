class Room {
    static validate(roomData) {
        if (!roomData.name || typeof roomData.name !== 'string') {
            throw new Error('Room name is required');
        }
        return true;
    }
}

export default new Room();