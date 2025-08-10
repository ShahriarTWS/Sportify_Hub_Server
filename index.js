const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const cookieParser = require('cookie-parser');
dotenv.config();
const app = express();
const port = process.env.PORT || 3000;

const admin = require("firebase-admin");

const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf-8');
const serviceAccount = JSON.parse(decoded);

const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

app.use(cors({
    origin: 'https://sportifyhub.web.app',
    // origin: 'http://localhost:5173',
    credentials: true,
}));
app.use(express.json());
app.use(cookieParser());



app.get('/', (req, res) => {
    res.send('Server is running');
});

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.zkmnmze.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});




admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});


const verifyFirebaseToken = async (req, res, next) => {
    let token;

    if (req.cookies?.token) {
        token = req.cookies.token;
    }

    else if (req.headers?.authorization?.startsWith('Bearer ')) {
        token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
        return res.status(401).send({ message: 'unauthorized access' });
    }

    try {
        const decoded = await admin.auth().verifyIdToken(token);
        req.decoded = decoded;
        next();
    } catch (error) {
        return res.status(401).send({ message: 'unauthorized access' });
    }
};





async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        // await client.connect();

        const eventsCollection = client.db('sportify-hub').collection('events');
        const bookingCollection = client.db('sportify-hub').collection('bookings');

        //======================================================================
        app.post('/login', async (req, res) => {
            const { token } = req.body;

            if (!token) {
                return res.status(400).send({ message: 'Token is required' });
            }

            try {
                const decoded = await admin.auth().verifyIdToken(token);

                res.cookie('token', token, {
                    httpOnly: true,
                    secure: process.env.NODE_ENV === 'production', // only true in production
                    sameSite: 'Lax',
                    maxAge: 60 * 60 * 1000, // 1 hour
                });

                res.send({ message: 'Login successful' });
            } catch (error) {
                console.error('Login error:', error);
                res.status(401).send({ message: 'Unauthorized' });
            }
        });
        //-------------------------------------------------------------

        app.post('/logout', (req, res) => {
            res.clearCookie('token');
            res.send({ message: 'Logged out successfully' });
        });

        //======================================================================

        app.get('/events/:id', async (req, res) => {
            const id = req.params.id;
            console.log("Requested ID:", id);
            const query = { _id: new ObjectId(id) };
            const result = await eventsCollection.findOne(query);
            if (!result) {
                return res.status(404).send({ error: 'Event not found' });
            }
            res.send(result);
        });

        app.post('/events', verifyFirebaseToken, async (req, res) => {
            const { creatorEmail } = req.body;
            if (creatorEmail !== req.decoded.email) {
                return res.status(403).send({ message: 'forbidden access' })
            }
            const newEvent = req.body;
            const result = await eventsCollection.insertOne(newEvent);
            res.send(result);
        });

        app.get('/all-events', async (req, res) => {
            try {
                const now = new Date();
                const bangladeshOffsetMs = 6 * 60 * 60 * 1000;
                const bdDate = new Date(now.getTime() + bangladeshOffsetMs);

                const filter = { date: { $gte: bdDate.toISOString() } };

                const events = await eventsCollection.find(filter).toArray();
                res.send(events);
            } catch (error) {
                console.error('Error fetching events:', error);
                res.status(500).send({ error: 'Internal Server Error' });
            }
        });


        //---------------------------JWT
        app.get('/events', verifyFirebaseToken, async (req, res) => {
            const { creatorEmail } = req.query;
            if (creatorEmail !== req.decoded.email) {
                return res.status(403).send({ message: 'forbidden access' })
            }
            const filter = creatorEmail ? { creatorEmail } : {};

            try {
                const now = new Date();
                const bangladeshOffsetMs = 6 * 60 * 60 * 1000;
                const bdDate = new Date(now.getTime() + bangladeshOffsetMs);

                filter.date = { $gte: bdDate.toISOString() };

                const events = await eventsCollection.find(filter).toArray();
                res.send(events);
            } catch (error) {
                console.error('Error fetching events:', error);
                res.status(500).send({ error: 'Internal Server Error' });
            }
        });


        app.delete('/events/:id', async (req, res) => {
            const id = req.params.id;
            try {
                const result = await eventsCollection.deleteOne({ _id: new ObjectId(id) });
                if (result.deletedCount === 1) {
                    res.send({ message: 'Event deleted successfully' });
                } else {
                    res.status(404).send({ error: 'Event not found or already deleted' });
                }
            } catch (error) {
                console.error('Error deleting event:', error);
                res.status(500).send({ error: 'Internal server error' });
            }
        });


        // Update event by id
        app.put('/events/:id', verifyFirebaseToken, async (req, res) => {
            const id = req.params.id;
            const updateData = req.body;
            const { creatorEmail } = req.body;
            if (creatorEmail !== req.decoded.email) {
                return res.status(403).send({ message: 'forbidden access' })
            }

            try {
                const filter = { _id: new ObjectId(id) };
                const updateDoc = { $set: updateData };

                const result = await eventsCollection.updateOne(filter, updateDoc);

                if (result.matchedCount === 0) {
                    return res.status(404).json({ error: 'Event not found' });
                }

                res.json({ message: 'Event updated successfully' });
            } catch (error) {
                console.error('Error updating event:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });


        // BOOKINGS APIs

        // POST /bookings - book an event (only once per user per event)
        app.post('/bookings', async (req, res) => {
            const {
                id,
                name,
                date,
                location,
                creatorName,
                creatorEmail,
                user_email,
                booking_time,
            } = req.body;

            if (!id || !user_email) {
                return res.status(400).json({ error: 'Event ID and user email are required' });
            }
            try {
                // Check if booking exists for this user and event
                const existingBooking = await bookingCollection.findOne({
                    eventId: id,
                    userEmail: user_email,
                });

                if (existingBooking) {
                    return res.status(409).json({ error: 'You have already booked this event' });
                }

                const bookingDoc = {
                    eventId: id,
                    eventName: name,
                    eventDate: date,
                    eventLocation: location,
                    eventCreatorName: creatorName || 'Admin',
                    eventCreatorEmail: creatorEmail || '',
                    userEmail: user_email,
                    bookingTime: booking_time || new Date().toISOString(),
                };

                const result = await bookingCollection.insertOne(bookingDoc);

                res.status(201).json({
                    message: 'Booking successful',
                    booking: result.insertedId,
                });
            } catch (error) {
                console.error('Error processing booking:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });

        // -------------JWT
        app.get('/bookings', verifyFirebaseToken, async (req, res) => {
            const { user_email } = req.query;

            if (user_email !== req.decoded.email) {
                return res.status(403).send({ message: 'forbidden access' })
            }
            try {
                const filter = user_email ? { userEmail: user_email } : {};
                const bookings = await bookingCollection.find(filter).toArray();
                res.json(bookings);
            } catch (error) {
                console.error('Error fetching bookings:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });


        // GET /bookings/count/:id - Count bookings for an event
        app.get('/bookings/count/:id', async (req, res) => {
            const eventId = req.params.id;

            try {
                const count = await bookingCollection.countDocuments({ eventId: eventId });
                res.json({ count });
            } catch (error) {
                console.error('Error counting bookings:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });


        // DELETE a booking by ID
        app.delete('/bookings/:id', async (req, res) => {
            const bookingId = req.params.id;

            try {
                const result = await bookingCollection.deleteOne({ _id: new ObjectId(bookingId) });

                if (result.deletedCount === 1) {
                    res.status(200).json({ message: 'Booking deleted successfully' });
                } else {
                    res.status(404).json({ error: 'Booking not found' });
                }
            } catch (error) {
                console.error('Error deleting booking:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
        });


        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Don't close client connection here
    }
}
run().catch(console.dir);

app.listen(port, () => {
    console.log(`Server running on port ${port}`);
});
