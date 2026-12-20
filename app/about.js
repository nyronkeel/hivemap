'use strict';
const repository='https://github.com/nyronkeel/hivemap';
const supportURL='';
function projectInfo(){
  const link=(url,title)=>'<a target="_blank" rel="noopener noreferrer" href="'+url+'">'+tr(title)+'</a>';
  return '<section class="projectInfo">'+
    '<p>'+tr('Explore the flat Earth and neighboring worlds beyond the ice walls on an interactive 3D map. Watch day turn to night, track the weather and explore the night sky.')+'</p>'+
    '<p>'+tr('Hive Map is open source. You can copy, change, share and sell the original code under 0BSD. Maps, data and libraries have their own licenses.')+'</p>'+
    '<div>'+link(repository,'Project on GitHub')+link(repository+'#sources-and-licenses','View licenses')+'</div>'+
    '<h3>'+tr('Support the author')+'</h3>'+
    '<p>'+tr('I built Hive Map in Ukraine, where I live through the war and missile attacks. I currently have no income and I’m in debt. If you enjoy the map and are able to help, any donation supports me personally and helps me keep working on the project. Thank you.')+'</p>'+
    (supportURL?'<div class="support">'+link(supportURL,'Support the author')+'</div>':'')+
    '</section><hr>';
}

/* Microsoft Global ML Building Footprints · Odesa and Monaco
Community Data License Agreement - Permissive - Version 2.0

This is the Community Data License Agreement - Permissive, Version 2.0 (the "agreement"). Data Provider(s) and Data Recipient(s) agree as follows:

1. Provision of the Data

1.1. A Data Recipient may use, modify, and share the Data made available by Data Provider(s) under this agreement if that Data Recipient follows the terms of this agreement.

1.2. This agreement does not impose any restriction on a Data Recipient's use, modification, or sharing of any portions of the Data that are in the public domain or that may be used, modified, or shared under any other legal exception or limitation.

2. Conditions for Sharing Data

2.1. A Data Recipient may share Data, with or without modifications, so long as the Data Recipient makes available the text of this agreement with the shared Data.

3. No Restrictions on Results

3.1. This agreement does not impose any restriction or obligations with respect to the use, modification, or sharing of Results.

4. No Warranty; Limitation of Liability

4.1. All Data Recipients receive the Data subject to the following terms:

THE DATA IS PROVIDED ON AN "AS IS" BASIS, WITHOUT REPRESENTATIONS, WARRANTIES OR CONDITIONS OF ANY KIND, EITHER EXPRESS OR IMPLIED INCLUDING, WITHOUT LIMITATION, ANY WARRANTIES OR CONDITIONS OF TITLE, NON-INFRINGEMENT, MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.

NO DATA PROVIDER SHALL HAVE ANY LIABILITY FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING WITHOUT LIMITATION LOST PROFITS), HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE DATA OR RESULTS, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.

5. Definitions

5.1. "Data" means the material received by a Data Recipient under this agreement.

5.2. "Data Provider" means any person who is the source of Data provided under this agreement and in reliance on a Data Recipient's agreement to its terms.

5.3. "Data Recipient" means any person who receives Data directly or indirectly from a Data Provider and agrees to the terms of this agreement.

5.4. "Results" means any outcome obtained by computational analysis of Data, including for example machine learning models and models' insights.
*/
