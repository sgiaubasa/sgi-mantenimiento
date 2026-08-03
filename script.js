
const mongoose = require('mongoose');
const ItemPlan = require('./backend/models/ItemPlan');
mongoose.connect('mongodb://127.0.0.1:27017/sgi-mantenimiento').then(async () => {
    try {
        const res = await ItemPlan.updateMany({ equipo: /Grupo Electr/i }, { $set: { mesInicio: 1 } });
        console.log('Updated:', res.modifiedCount);
    } catch(e) { console.error(e); }
    finally { mongoose.disconnect(); }
})

