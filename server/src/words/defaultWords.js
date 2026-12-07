// Built-in word bank. Used whenever the Google Sheet can't be reached, so the game always works.
export const DEFAULT_CATEGORIES = {
  'Bollywood Movies': [
    'Sholay', 'Dilwale Dulhania Le Jayenge', '3 Idiots', 'Lagaan', 'Dangal', 'Zindagi Na Milegi Dobara',
    'Gully Boy', 'Andhadhun', 'Queen', 'Taare Zameen Par', 'PK', 'Jab We Met', 'Chak De India',
    'Kabhi Khushi Kabhie Gham', 'Hera Pheri', 'Golmaal', 'Kahaani', 'Barfi', 'Dil Chahta Hai',
    'Rang De Basanti', 'Munna Bhai MBBS', 'Krrish', 'Don', 'Om Shanti Om', 'Kal Ho Naa Ho',
    'Yeh Jawaani Hai Deewani', 'Stree', 'Drishyam', 'Bhaag Milkha Bhaag', 'Swades',
  ],
  'Indian Food': [
    'Biryani', 'Vada Pav', 'Pav Bhaji', 'Masala Dosa', 'Idli', 'Pani Puri', 'Chole Bhature', 'Butter Chicken',
    'Paneer Tikka', 'Samosa', 'Dhokla', 'Misal Pav', 'Rajma Chawal', 'Poha', 'Jalebi', 'Gulab Jamun',
    'Rasgulla', 'Modak', 'Puran Poli', 'Dal Makhani', 'Momos', 'Kathi Roll', 'Upma', 'Thali', 'Maggi',
    'Kulfi', 'Lassi', 'Masala Chai', 'Bhel Puri', 'Aloo Paratha',
  ],
  Cricketers: [
    'Sachin Tendulkar', 'Virat Kohli', 'MS Dhoni', 'Rohit Sharma', 'Jasprit Bumrah', 'Kapil Dev',
    'Sunil Gavaskar', 'Rahul Dravid', 'Sourav Ganguly', 'Yuvraj Singh', 'Anil Kumble', 'Harbhajan Singh',
    'Hardik Pandya', 'Ravindra Jadeja', 'Shubman Gill', 'Rishabh Pant', 'KL Rahul', 'Virender Sehwag',
    'Zaheer Khan', 'Suryakumar Yadav', 'Mithali Raj', 'Smriti Mandhana', 'Ravichandran Ashwin',
    'Gautam Gambhir', 'VVS Laxman', 'Mohammed Shami', 'Shikhar Dhawan', 'Ajinkya Rahane',
    'Cheteshwar Pujara', 'Ishant Sharma',
  ],
  'Places in India': [
    'Taj Mahal', 'Goa', 'Manali', 'Ladakh', 'Kerala Backwaters', 'Jaipur', 'Varanasi', 'Rishikesh',
    'Mumbai Local', 'Marine Drive', 'Gateway of India', 'India Gate', 'Qutub Minar', 'Red Fort', 'Lonavala',
    'Ooty', 'Darjeeling', 'Andaman', 'Hampi', 'Udaipur', 'Shimla', 'Golden Temple', 'Mysore Palace',
    'Rann of Kutch', 'Kanyakumari', 'Sundarbans', 'Charminar', 'Hawa Mahal', 'Mahabaleshwar', 'Coorg',
  ],
  'World Landmarks': [
    'Eiffel Tower', 'Statue of Liberty', 'Great Wall of China', 'Pyramids of Giza', 'Colosseum', 'Big Ben',
    'Burj Khalifa', 'Sydney Opera House', 'Machu Picchu', 'Mount Everest', 'Niagara Falls',
    'Leaning Tower of Pisa', 'Christ the Redeemer', 'Petra', 'Angkor Wat', 'Stonehenge', 'Golden Gate Bridge',
    'Times Square', 'Disneyland', 'Grand Canyon', 'Santorini', 'Maldives', 'Dubai Mall', 'Venice', 'Bali',
    'Mount Fuji', 'Sahara Desert', 'Amazon Rainforest', 'Antarctica', 'Las Vegas',
  ],
  Animals: [
    'Elephant', 'Tiger', 'Peacock', 'Giraffe', 'Kangaroo', 'Penguin', 'Dolphin', 'Octopus', 'Cheetah', 'Panda',
    'Koala', 'Camel', 'Crocodile', 'Owl', 'Parrot', 'Snake', 'Monkey', 'Horse', 'Zebra', 'Shark', 'Whale',
    'Bat', 'Butterfly', 'Honeybee', 'Lion', 'Wolf', 'Fox', 'Rabbit', 'Tortoise', 'Flamingo',
  ],
  Jobs: [
    'Doctor', 'Teacher', 'Pilot', 'Chef', 'Police Officer', 'Firefighter', 'Astronaut', 'Lawyer', 'Engineer',
    'Dentist', 'Barber', 'Photographer', 'Journalist', 'Farmer', 'Electrician', 'Plumber', 'Software Developer',
    'Nurse', 'Actor', 'Magician', 'Detective', 'Architect', 'Tailor', 'Auto Rickshaw Driver', 'Shopkeeper',
    'Delivery Partner', 'YouTuber', 'Wedding Planner', 'Scientist', 'Cricket Umpire',
  ],
  'Everyday Objects': [
    'Umbrella', 'Toothbrush', 'Pressure Cooker', 'Ceiling Fan', 'Mobile Charger', 'Remote Control', 'Mirror',
    'Pillow', 'Water Bottle', 'Wallet', 'Spectacles', 'Backpack', 'Headphones', 'Laptop', 'Alarm Clock',
    'Scissors', 'Candle', 'Broom', 'Bucket', 'Keys', 'Sunglasses', 'Calculator', 'Hair Dryer', 'Tiffin Box',
    'Mosquito Net', 'Matchbox', 'Comb', 'Steel Glass', 'Doormat', 'Calendar',
  ],
  'Apps & Brands': [
    'WhatsApp', 'Instagram', 'YouTube', 'Netflix', 'Spotify', 'Google Maps', 'Swiggy', 'Zomato', 'Amazon',
    'Flipkart', 'Paytm', 'PhonePe', 'Uber', 'Ola', 'Rapido', 'Myntra', 'Snapchat', 'LinkedIn', 'Telegram',
    'Truecaller', 'Hotstar', 'ChatGPT', 'Gmail', 'Zoom', 'Blinkit', 'Zepto', 'BookMyShow', 'IRCTC',
    'Google Pay', 'Duolingo',
  ],
  'Festivals & Occasions': [
    'Diwali', 'Holi', 'Ganesh Chaturthi', 'Navratri', 'Eid', 'Christmas', 'Durga Puja', 'Onam', 'Pongal',
    'Lohri', 'Makar Sankranti', 'Raksha Bandhan', 'Janmashtami', 'Gudi Padwa', 'Baisakhi', "New Year's Eve",
    'Birthday Party', 'Wedding Reception', 'Sangeet', 'Haldi Ceremony', 'College Fest', 'IPL Final',
    'Independence Day', 'Republic Day', 'Halloween', "Valentine's Day", 'Farewell Party', 'Office Party',
    'Housewarming', 'Baby Shower',
  ],
  'Sports & Games': [
    'Football', 'Badminton', 'Kabaddi', 'Chess', 'Carrom', 'Ludo', 'Tennis', 'Basketball', 'Hockey', 'Kho Kho',
    'Swimming', 'Boxing', 'Wrestling', 'Table Tennis', 'Volleyball', 'Gilli Danda', 'Snakes and Ladders',
    'Monopoly', 'Uno', 'Antakshari', 'Pictionary', 'Hide and Seek', 'Golf', 'Formula 1', 'Archery', 'Skating',
    'Surfing', 'Bowling', 'Marathon', 'Yoga',
  ],
  'School & College': [
    'Exam Hall', 'Canteen', 'Library', "Principal's Office", 'Hostel', 'Attendance', 'Assignment', 'Viva',
    'Bunk', 'Proxy', 'Lab Practical', 'Annual Day', 'Sports Day', 'Backbencher', 'Topper', 'Internship',
    'Placement', 'Group Project', 'Mid-sem', 'Result Day', 'School Bus', 'Uniform', 'PT Period', 'Blackboard',
    'Tuition', 'Report Card', 'Notice Board', 'Lunch Break', 'Freshers Party', 'Viva Voce',
  ],
}
