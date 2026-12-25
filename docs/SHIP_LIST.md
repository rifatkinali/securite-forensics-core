# The list of the ship

[Overview](../README.md) · [Report on control commands](NETWORK.md) · [Glossary](GLOSSARY.md)

After an incident the first question is often whether a computer belonged on the network. A recording cannot answer it. A list that was written before can. This form helps a ship to write it.

## Fill it in

Open [ship-list.html](ship-list.html) on GitHub, choose *Download raw file* and open the saved file in a browser. Nothing is installed or sent, and it also works without the internet. *Show an example* fills in an invented ship.

1. **Begin small.** Start with propulsion, steering and electrical power. A short list that is right helps more than a long one that is guessed.
2. **Take the entries from the drawings, the type plates and the service reports.** Do not take them from a recording of the network, because a foreign computer would then be on the list.
3. **Say for each computer whether it may give commands** or only reads. If nobody knows, leave *not known*. The report then treats it as not on the list, and the form reminds you.
4. **Ask the yard or the maker what the registers do.** Begin with those that stop the engine or move the rudder. The numbers start at 0, but many lists start at 1.
5. **Write down service work when it happens,** also remote connections, with the offset of the clock from UTC.
6. **Save the list and print it.** The page keeps nothing when it is closed. Open the saved file again to change it.

The list shows how to reach the controls of the ship. Give it only to people who need it, and never attach it to a public issue.

## What you get

| Button | File | Use |
|---|---|---|
| Save the list | `ship-list.txt` | Open it again in the form. Choose it on the page of SECURITE Forensics or add `--ship=ship-list.txt` to [the report on control commands](NETWORK.md#the-list-of-the-ship) |
| Equipment for Excel | `ship-equipment.csv` | A table of the computers and control devices |
| Software for Excel | `ship-software.csv` | A table of the programs |
| Print | Paper or PDF | A copy on board that can be read without a computer |

## The inventory of the class

IACS UR E26 asks for a vessel asset inventory that is kept up to date for the life of the ship (Rev.1, section 4.1.1). Its content is in [UR E27 Rev.1](https://iacs.s3.af-south-1.amazonaws.com/wp-content/uploads/2022/05/29103854/UR-E27-Rev.1-Sep-2023-UL.pdf), section 3.1.1. The fields with * in the form follow that section. The choices under *Belongs to* follow the systems in [UR E26 Rev.1](https://iacs.s3.af-south-1.amazonaws.com/wp-content/uploads/2022/02/04140503/UR-E26-Rev.1-Nov-2023-CR.pdf), section 1.3.2.

The other fields are not in that section. The report needs the role and the network address, and the place helps to find the device.

**A filled list is not an approval.** The form does not check whether the entries are true or complete, and the class also asks for drawings and descriptions that are not part of it. No class society has reviewed it, and it was not yet tried on a ship. Newer revisions and the rules of your class come first.
